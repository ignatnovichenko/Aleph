# T3 Code lead work

Adapted from [packages/client-runtime/src/state/lead.ts](https://github.com/pingdotgg/t3code/blob/4e0c2ace3b8a796273adff1ce1528d74b5ee0824/packages/client-runtime/src/state/lead.ts), blob `05455c2a8eba728a276408a488fd4e0587d09760`, MIT.

The leadRowThreadKey, LEAD_THREAD_GROUPS, threadKeys, leadThreadGroup and orderLeadRows functions in packages/client-runtime/src/state/leadWork.ts come from the proposed T3 Code Leads change. Local changes narrow the request type, keep helper exports internal and use existing Up request semantics. A filtered view retains ancestors. The web subagents panel and the mobile agents sheet use the same ordering. Neither client requires the experimental T3 server schema.
