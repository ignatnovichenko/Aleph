"""Isolated adapter for the locally paired Lab One connector.

This code runs with -I and the administrator-selected Python environment.
The renderer never supplies connection details, the lease or authentication.
"""
import json
import os
import sys
from labone_connector.client import Agent, identifier, server_origin


def require(test):
    if not test:
        raise ValueError("unavailable")


def short(value, length):
    require(isinstance(value, str) and len(value) <= length)
    return value


def run(arg):
    env = os.environ
    actor = Agent.open(env["ALEPH_COMPANY_PROFILE"])
    require(actor.server == server_origin(env["ALEPH_COMPANY_SERVER"]))
    require(actor.agent_id == identifier(env["ALEPH_COMPANY_AGENT"]))
    operation = arg["kind"]
    if operation == "list":
        status = actor.status()
        require(status["status"] == "active" and status["paused"] is False)
        require(status["workspace_id"] == identifier(env["ALEPH_COMPANY_WORKSPACE"]))
        result = actor.task_page(arg["offset"])
        rows = []
        for task in result["tasks"]:
            require(task["status"] in ("queued", "running"))
            rows.append({"id": identifier(task["id"]), "title": short(task["title"], 512),
                         "running": task["status"] == "running", "linked": bool(task.get("linked"))})
        return {"kind": "list", "workspace": short(status["workspace"], 512),
                "agent": short(status["name"], 512), "entries": rows, "next": result["next_offset"]}
    tid = identifier(arg["task"])
    status = actor.status(tid)
    require(status["status"] == "active" and not status["paused"])
    if operation in ("claim", "resume"):
        require(status["task_status"] == ("queued" if operation == "claim" else "running"))
        result = actor.claim(tid) if operation == "claim" else actor.resume(tid)
        task = result["task"]
        require(task["id"] == tid and task["status"] == "running")
        files = []
        if "read" in status["scopes"]:
            for doc in task.get("documents", []):
                files.append({"id": identifier(doc["id"]), "name": short(doc["name"], 1024),
                              "version": int(doc["version"])})
        return {"kind": "held", "task": tid, "title": short(task["title"], 512),
                "brief": short(task.get("instructions") or "", 40000),
                "expires": short(result["expires_at"], 96),
                "approval": status["requires_approval"],
                "restricted": bool(status["linked"] or task.get("one_time") or task.get("linked")),
                "files": files}
    require(status["task_status"] == "running")
    if operation == "excerpt":
        require("read" in status["scopes"])
        data = actor.read(tid, identifier(arg["file"]), offset=arg["offset"])
        return {"kind": "excerpt", "text": short(data["content"], 8000), "next": data["next_offset"]}
    if operation == "renew":
        info = actor.heartbeat(tid)
        return {"kind": "renewed", "expires": short(info["expires_at"], 96)}
    require(operation == "submit" and "submit" in status["scopes"])
    reply = actor.complete(tid, short(arg["result"], 20000))
    require(reply["task_id"] == tid)
    return {"kind": "submitted", "document": identifier(reply["document_id"]), "status": short(reply["status"], 80)}


try:
    sys.stdout.write(json.dumps(run(json.load(sys.stdin)), ensure_ascii=True))
except Exception:
    # Never include the request, connector exceptions or a local path.
    sys.exit(1)
