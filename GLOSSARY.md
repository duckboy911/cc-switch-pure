# CC Switch Pure

A lightweight provider switcher, local proxy router, and usage analytics workspace for Claude Code, Codex, Pi, DeepSeek Harness, and ZCode that manages endpoints, credentials, protocol translation, multi-provider aggregation, and token cost visibility without taking ownership of each tool's wider configuration.

## Language

**Target Agent**:
An external AI coding tool whose connection settings this application manages (Claude Code, Codex, Pi, DeepSeek Harness, and ZCode).
_Avoid_: Tool, App, Client, CLI

**Provider**:
A saved upstream API entry scoped to a single **Target Agent** — either an official API key or a third-party relay — supplying the endpoint, credentials, and model configuration used for a **Switch** or **Local Proxy** route.
_Avoid_: Account, Supplier, Vendor, Relay, Profile

**Active Provider**:
The **Provider** currently serving a **Target Agent** — either written directly to its **Live Config** in **Direct Mode** or selected as the default upstream route in **Routing Mode**.
_Avoid_: Current profile, Default provider, Selected endpoint

**Live Config**:
The native configuration owned by a **Target Agent** that determines how it connects to a model endpoint at runtime.
_Avoid_: Target file, User config, Settings file

**Owned Fields**:
The bounded set of connection, authentication, protocol, and model fields inside a **Live Config** that this application is permitted to modify; every other setting belongs exclusively to the **Target Agent** and user.
_Avoid_: Common config, Managed settings, Shared snippet

**Switch**:
The atomic replacement of a **Target Agent**'s **Owned Fields** in its **Live Config** with those of a chosen **Provider** (or **Local Proxy** takeover contract), leaving all non-owned settings untouched.
_Avoid_: Sync, Apply, Merge

**Direct Mode**:
The operating mode in which a **Target Agent** connects directly to its **Active Provider** without traversing the **Local Proxy**.
_Avoid_: Native mode, Unproxied mode, Bypass

**Local Proxy**:
The resident loopback reverse proxy run by this application to handle cross-protocol translation, streaming compatibility fixes, **Failover**, and **Aggregation** for a **Target Agent**.
_Avoid_: Gateway, Tunnel, Sidecar

**Routing Mode**:
The operating mode in which a **Target Agent**'s **Live Config** points to the **Local Proxy**, allowing upstream **Provider** switching and protocol translation without rewriting live files on every route change.
_Avoid_: Takeover mode, Proxy mode, Intercept mode

**Aggregation**:
A **Routing Mode** arrangement (also called a Stack) in which multiple **Providers** are exposed simultaneously to a **Target Agent** through a unified model catalog routed by the **Local Proxy**.
_Avoid_: Pool, Bundle, Multi-provider mode

**Failover**:
Automatic rerouting by the **Local Proxy** to the next healthy **Provider** in a **Target Agent**'s ordered failover queue when the current upstream fails or trips its circuit breaker.
_Avoid_: Fallback, Retry chain, Load balancing

**Config Drift**:
A mismatch between the **Owned Fields** currently present in a **Target Agent**'s **Live Config** and the state expected by this application, caused by external edits.
_Avoid_: Out of sync, Dirty state, Conflict

**Additive Mode**:
The management model used for **Target Agents** (Pi, DeepSeek Harness, and ZCode) whose **Live Config** holds multiple **Providers** concurrently rather than a single **Active Provider**, so adding, editing, or removing a **Provider** updates only its own entry while leaving other entries intact.
_Avoid_: Multi-entry mode, Append mode, Overlay mode

**Usage Center**:
The unified cost and token analytics view combining live **Local Proxy** request accounting with incremental scans of each **Target Agent**'s local session logs, priced against editable model rates and display currency exchange rates.
_Avoid_: Telemetry, Billing dashboard, Quota monitor
