package main

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"sync"
)

type access uint8

const (
	hidden access = iota
	read
	write
)

type rules struct {
	Owner    string `json:"owner"`
	Revision string `json:"revision"`
	Teams    []team `json:"teams"`
}

func (r rules) permission(a account, project string) (access, []string) {
	var permission access
	var groups []string
	if a.ID == "" || r.Owner == "" {
		return hidden, nil
	}
	own := a.Owner && a.ID == r.Owner
	if own {
		permission = write
	}
	for _, tm := range r.Teams {
		for _, p := range tm.Projects {
			if p.ID != project {
				continue
			}
			if own {
				groups = append(groups, tm.Name)
				break
			}
			for _, u := range tm.Members {
				if u.ID != a.ID {
					continue
				}
				groups = append(groups, tm.Name)
				if u.Write {
					permission = write
				} else if permission < read {
					permission = read
				}
			}
			break
		}
	}
	return permission, groups
}

func (r rules) visible(a account) bool {
	if a.ID == "" || r.Owner == "" {
		return false
	}
	if a.Owner && a.ID == r.Owner {
		return true
	}
	for _, tm := range r.Teams {
		for _, u := range tm.Members {
			if u.ID == a.ID {
				return true
			}
		}
	}
	return false
}

func shareable(cwd, profileHome string) bool {
	home, _ := os.UserHomeDir()
	path := filepath.Clean(cwd)
	return filepath.IsAbs(path) && path != "/" && path != home && path != profileHome &&
		!strings.HasPrefix(path, profileHome+"/")
}

// Settings are tied to the host login and network. A different login never
// inherits shares. Only projects discovered locally can be granted.
type policy struct {
	mu    sync.RWMutex
	dir   string
	r     rules
	known map[string]project
}

func (p *policy) path(owner string) string { return filepath.Join(p.dir, "teams-"+owner+".json") }
func (p *policy) load(owner string) error {
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.r.Owner == owner {
		return nil
	}
	p.r = rules{}
	p.known = map[string]project{}
	if !hexID.MatchString(owner) {
		return os.ErrInvalid
	}
	data, err := os.ReadFile(p.path(owner))
	if os.IsNotExist(err) {
		p.r = rules{Owner: owner, Revision: randomID()}
		return nil
	}
	var loaded rules
	if err != nil || len(data) > 2<<20 || json.Unmarshal(data, &loaded) != nil || loaded.Owner != owner || loaded.Revision == "" {
		return os.ErrInvalid
	}
	p.r = loaded
	return nil
}
func (p *policy) current() rules {
	p.mu.RLock()
	defer p.mu.RUnlock()
	return p.r
}
func (p *policy) remember(rows []summary) {
	p.mu.Lock()
	defer p.mu.Unlock()
	for _, s := range rows {
		if s.LocalFolder != "" && len(s.LocalFolder) <= 2048 && len(p.known) < 50000 {
			p.known[s.Project] = project{ID: s.Project, Profile: s.Profile, Folder: s.LocalFolder, ProfileName: s.ProfileName}
		}
	}
}

func (p *policy) change(req request, owner string, members []member) code {
	p.mu.Lock()
	defer p.mu.Unlock()
	if owner == "" || p.r.Owner != owner {
		return denied
	}
	if req.ConfigRevision != p.r.Revision {
		return changed
	}
	next := rules{Owner: owner, Revision: randomID()}
	var prior team
	target := req.Remove
	if req.Team != nil {
		if target != "" {
			return invalid
		}
		target = req.Team.ID
	}
	for _, t := range p.r.Teams {
		if t.ID == target {
			prior = t
			continue
		}
		next.Teams = append(next.Teams, t)
	}
	if target != "" && prior.ID == "" {
		return changed
	}
	if req.Team != nil {
		t := req.Team
		if len(next.Teams) >= 128 || len(t.Projects) == 0 || len(t.Members) == 0 || len(t.Projects) > 256 || len(t.Members) > 256 {
			return invalid
		}
		clean := team{ID: target, Name: label(t.Name, 100)}
		if clean.Name == "" {
			return invalid
		}
		if clean.ID == "" {
			clean.ID = randomID()
		}
		for _, other := range next.Teams {
			if strings.EqualFold(other.Name, clean.Name) {
				return invalid
			}
		}
		known := map[string]project{}
		for _, s := range prior.Projects {
			known[s.ID] = s
		}
		for _, s := range t.Projects {
			if v, ok := p.known[s.ID]; ok {
				known[s.ID] = v
			}
		}
		users := map[string]member{}
		for _, u := range prior.Members {
			users[u.ID] = u.member
		}
		for _, u := range members {
			users[u.ID] = u
		}
		for _, s := range t.Projects {
			v, ok := known[s.ID]
			if !ok {
				return invalid
			}
			clean.Projects = append(clean.Projects, v)
			delete(known, s.ID)
		}
		for _, u := range t.Members {
			v, ok := users[u.ID]
			if !ok || v.ID == owner || v.ID == "" {
				return invalid
			}
			clean.Members = append(clean.Members, grant{member: v, Write: u.Write})
			delete(users, u.ID)
		}
		next.Teams = append(next.Teams, clean)
	} else if target == "" {
		return invalid
	}
	data, err := json.Marshal(next)
	if err != nil || len(data) > 2<<20 {
		return invalid
	}
	tmp, err := os.CreateTemp(p.dir, ".access-*")
	if err != nil {
		return unavailable
	}
	defer os.Remove(tmp.Name())
	_, err = tmp.Write(data)
	if err == nil {
		err = tmp.Sync()
	}
	closed := tmp.Close()
	if err != nil || closed != nil || os.Rename(tmp.Name(), p.path(owner)) != nil {
		return unavailable
	}
	p.r = next
	return ""
}
