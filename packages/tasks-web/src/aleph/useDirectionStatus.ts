import { useGT } from "gt-react";
import { statusGroupKey } from "@t3tools/tasks-client/taskStatusGroups";

// Statuses in Up are user editable. Only translate standard workflow names.
export function useDirectionStatus() {
  const gt = useGT();
  return (status: string) => {
    switch (statusGroupKey(status)) {
      case "needs you": return gt`Needs You`;
      case "needs input": return gt`Needs Input`;
      case "needs review": return gt`Needs Review`;
      case "in review": return gt`In Review`;
      case "in progress": return gt`In Progress`;
      case "to do": return gt`To Do`;
      case "backlog": return gt`Backlog`;
      case "blocked": return gt`Blocked`;
      case "idea": return gt`Idea`;
      case "done": return gt`Done`;
      case "cancelled": return gt`Cancelled`;
      case "failed": return gt`Failed`;
      case "queued": return gt`Queued`;
      case "to verify": return gt`To Verify`;
      default: return status;
    }
  };
}
