# CC Switch Pure

A minimal provider switcher that lets developers switch API endpoints, keys, and models for AI coding tools without taking ownership of their wider configuration.

## Language

**Target Agent**:
An external AI coding tool whose connection settings this application switches (currently Claude Code and Codex).
_Avoid_: Tool, App, Client, CLI

**Provider**:
A saved upstream API entry scoped to a single **Target Agent** — either an official API key or a third-party relay — supplying the endpoint, credentials, and model selection used for a **Switch**.
_Avoid_: Account, Supplier, Vendor, Relay, Profile

**Active Provider**:
The single **Provider** currently applied to a **Target Agent**'s **Live Config**, if any.
_Avoid_: Current profile, Default provider, Selected endpoint

**Live Config**:
The native configuration owned by a **Target Agent** that determines how it connects to a model endpoint at runtime.
_Avoid_: Target file, User config, Settings file

**Owned Fields**:
The bounded set of connection, authentication, and model fields inside a **Live Config** that this application is permitted to modify; every other setting belongs exclusively to the **Target Agent** and user.
_Avoid_: Common config, Managed settings, Shared snippet

**Switch**:
The atomic replacement of a **Target Agent**'s **Owned Fields** in its **Live Config** with those of a chosen **Provider**, leaving all non-owned settings untouched.
_Avoid_: Sync, Apply, Merge

**First-Write Backup**:
A one-time unaltered snapshot of a **Target Agent**'s **Live Config** captured immediately before this application modifies it for the very first time.
_Avoid_: Auto-backup, Snapshot history, Rollback point

**Config Drift**:
A mismatch between the **Owned Fields** currently present in a **Target Agent**'s **Live Config** and those of its **Active Provider**, caused by edits made outside this application.
_Avoid_: Out of sync, Dirty state, Conflict
