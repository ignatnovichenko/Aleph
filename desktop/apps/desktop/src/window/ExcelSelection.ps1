# Windows PowerShell, STA. Fixed program. All input is JSON from the signed-in
# desktop over private standard input. Never launch, activate, save or close Excel.
$ErrorActionPreference = 'Stop'
$WarningPreference = 'SilentlyContinue'
$ProgressPreference = 'SilentlyContinue'
$utf = New-Object System.Text.UTF8Encoding($false)
[Console]::InputEncoding = $utf
[Console]::OutputEncoding = $utf
$inv = [System.Globalization.CultureInfo]::InvariantCulture

function Reply($data) {
  [Console]::Out.WriteLine((ConvertTo-Json -InputObject $data -Depth 7 -Compress))
  [Console]::Out.Flush()
}

function Same-Object($a,$b) {
  if (($null -eq $a) -or ($null -eq $b)) { return $false }
  # Keep the original COM references alive until the one-shot confirmation.
  $x = [Runtime.InteropServices.Marshal]::GetIUnknownForObject($a)
  try {
    $y = [Runtime.InteropServices.Marshal]::GetIUnknownForObject($b)
    try { return $x -eq $y }
    finally { [void][Runtime.InteropServices.Marshal]::Release($y) }
  } finally { [void][Runtime.InteropServices.Marshal]::Release($x) }
}

function Current {
  if (!$xl.Ready -or !$xl.Visible -or $xl.Interactive -ne $true) {return $false}
  if (!(Same-Object $win $xl.ActiveWindow) -or !(Same-Object $wb $xl.ActiveWorkbook) -or !(Same-Object $ws $xl.ActiveSheet)) { return $false }
  if ([string]$wb.FullName -cne $path -or [string]$ws.Name -cne $sheet -or [string]$win.Hwnd -cne $hwnd) {return $false}
  $now = $xl.Selection
  if ($now.Areas.Count -ne 1 -or $now.Address($true,$true,1) -cne $address -or !(Same-Object $ws $now.Parent)) {return $false}
  # An indeterminate Hidden/MergeCells means a mixed selection. Do not expose
  # even a single hidden value to the renderer or guess about merged cells.
  if ($range.EntireColumn.Hidden -ne $false -or $range.EntireRow.Hidden -ne $false -or $range.MergeCells -ne $false) {return $false}
  return $true
}

function Editable {
  if ($wb.ReadOnly -or $wb.HasVBProject -or $ws.ProtectContents -or $wb.MultiUserEditing) {return $false}
  if (!$wb.Path -or $path -notmatch '^[A-Za-z]:\\.+\.xlsx$') {return $false}
  # Old Excel versions have no AutoSaveOn. Never opt a user into syncing.
  if (($null -ne $wb.PSObject.Properties['AutoSaveOn']) -and ($wb.AutoSaveOn -eq $true)) { return $false }
  if ($xl.CalculationState -ne 0) {return $false}
  return $true
}

function Display-Value($v) {
  if ($null -eq $v) {return ''}
  if ($v -is [double]) {return $v.ToString('G15',$inv)}
  if ($v -is [string] -or $v -is [bool]) {return [string]$v}
  throw 'Unsupported value'
}

function Same-Value($a,$b) {
  if (($null -eq $a) -or ($null -eq $b)) {return ($null -eq $a) -and ($null -eq $b)}
  if ($a.GetType() -ne $b.GetType()) {return $false}
  return $a.Equals($b)
}

function Same-Range {
  if (!(Current) -or !(Editable)) {return $false}
  $data = $range.Value2
  $expr = $range.Formula
  for ($r=1; $r -le $height; $r++) {
    for ($c=1; $c -le $width; $c++) {
      if (!(Same-Value $data[$r,$c] $values[$r,$c]) -or !(Same-Value $expr[$r,$c] $formulas[$r,$c])) {return $false}
    }
  }
  return $true
}

function Convert-Edit($cell,$original,[string]$value) {
  if ($cell.HasFormula -ne $false -or $cell.HasArray -or $cell.MergeCells -ne $false -or $cell.Hyperlinks.Count -ne 0 -or $null -ne $cell.ListObject) {throw 'Protected target'}
  if (($null -ne $cell.PSObject.Properties['HasSpill']) -and $cell.HasSpill) {throw 'Spill'}
  if (!(Same-Value $original $cell.Value2)) {throw 'Changed'}
  if ($value.Length -gt 300 -or $value -match '[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]' -or !$value.Trim()) {throw 'Plain values only'}
  if ($original -is [double]) {
    if ($cell.Value(10) -is [datetime] -or $cell.NumberFormat -match '(?i)[ymdhs%]') {throw 'Ambiguous number format'}
    if ($value -notmatch '^-?(0|[1-9][0-9]*)([.,][0-9]+)?$' -or ($value -replace '[^0-9]','').Length -gt 15) {throw 'Ambiguous number'}
    return [double]::Parse($value.Replace(',','.'),$inv)
  }
  if (($original -isnot [string]) -or $value -match "^\s*[=+@'-]") {throw 'Text only'}
  return [string]$value
}

$phase = 'closed'
$applied = 0
try {
  $xl = [Runtime.InteropServices.Marshal]::GetActiveObject('Excel.Application')
  $win = $xl.ActiveWindow
  $wb = $xl.ActiveWorkbook
  $ws = $xl.ActiveSheet
  $range = $xl.Selection
  $phase = 'range'
  $address = [string]$range.Address($true,$true,1)
  $hwnd = [string]$win.Hwnd
  $sheet = [string]$ws.Name
  $path = [string]$wb.FullName
  $height = [int]$range.Rows.Count
  $width = [int]$range.Columns.Count
  if ($width -lt 2 -or $height -lt 2 -or [long]$height*$width -gt 10000 -or !(Current)) {throw 'Select a table'}
  Reply @{stage='target';book=[string]$wb.Name;sheet=$sheet;address=$address;firstRow=[int]$range.Row;firstColumn=[int]$range.Column;rows=$height;cols=$width}
  if ([Console]::In.ReadLine() -cne 'read' -or !(Current)) {throw 'Selection changed'}
  $values = $range.Value2
  $formulas = $range.Formula
  $edit = Editable
  $lines = New-Object System.Collections.ArrayList
  $permissions = New-Object System.Collections.ArrayList
  $chars = 0
  for ($r=1; $r -le $height; $r++) {
    $line = New-Object System.Collections.ArrayList
    $writable = New-Object System.Collections.ArrayList
    for ($c=1; $c -le $width; $c++) {
      $v = $values[$r,$c]
      $s = Display-Value $v
      $chars += $s.Length
      if ($s.Length -gt 4000 -or $chars -gt 500000) {throw 'Excessive selection'}
      [void]$line.Add($s)
      $plain = ($v -is [string] -or $v -is [double]) -and $s.Length -le 300 -and $s.Trim().Length -gt 0 -and $s -notmatch '[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]'
      [void]$writable.Add([bool]($edit -and $plain -and $r -gt 1 -and ([string]$formulas[$r,$c]) -notmatch '^='))
    }
    [void]$lines.Add($line)
    [void]$permissions.Add($writable)
  }
  if (!(Current)) {throw 'Changed'}
  Reply @{stage='data';values=$lines;writable=$permissions}
  $inputLine = [Console]::In.ReadLine()
  if (!$inputLine) {exit 0}
  $phase = 'changed'
  $request = ConvertFrom-Json -InputObject $inputLine
  if ($request.action -cne 'apply' -or !(Same-Range)) {throw 'Changed'}
  $jobs = New-Object System.Collections.ArrayList
  $seen = @{}
  foreach ($item in $request.changes) {
    $r=1+[int]$item.row
    $c=1+[int]$item.column
    $key = "$r,$c"
    if ($seen[$key] -or $r -le 1 -or $r -gt $height -or $c -lt 1 -or $c -gt $width -or !$permissions[$r-1][$c-1]) {throw 'Unknown target'}
    $seen[$key] = $true
    $cell = $range.Cells.Item($r,$c)
    $v = Convert-Edit $cell $values[$r,$c] ([string]$item.after)
    [void]$jobs.Add(@{cell=$cell; value=$v; old=$values[$r,$c]; row=$r; col=$c})
  }
  if (!$jobs.Count -or !(Same-Range)) {throw 'Changed'}
  foreach ($job in $jobs) {
    if (!(Current) -or !(Editable) -or !(Same-Value $job.cell.Value2 $job.old) -or $job.cell.HasFormula -ne $false) {throw 'Changed'}
    $phase = 'uncertain'
    # Never evaluate input as a formula. Value2 avoids locale conversions of
    # numbers. The prefix also preserves numeric-looking literal text and IDs.
    if ($job.value -is [double]) { $job.cell.Value2 = $job.value }
    else { $job.cell.Value2 = "'" + $job.value }
    if ($job.cell.HasFormula -ne $false -or !(Same-Value $job.cell.Value2 $job.value)) {throw 'Not verified'}
    $applied++
  }
  if (!(Current)) {throw 'Focus changed'}
  foreach ($job in $jobs) {
    if ($job.cell.HasFormula -ne $false -or !(Same-Value $job.cell.Value2 $job.value)) {throw 'Changed after edit'}
  }
  Reply @{stage='verified';applied=$applied}
} catch {
  # Never include an exception, file path, cell contents or debug output.
  Reply @{stage=$phase;applied=$applied}
}
