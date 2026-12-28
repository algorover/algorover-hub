# Checking trading state

Identify the exchange, mode and instance. Use read-only queries for a status request. Name the account and time range when reporting figures.

| Question | What to read |
| --- | --- |
| Is the instance running? Is there a risk restriction? | `trading.instance.get` and `trading.state.get`. Report the desired and actual states, the reason for any restriction, and the available `actions`. |
| What are the balances, positions and P&L? | `trading.market.get` returns balances, positions, P&L and the latest account reconciliation. Label realized and unrealized P&L separately. |
| Did an order go through? What is still open? | Use `trading.orders.list` for orders, `trading.fills.list` for executions and `trading.positions.list` for positions. An accepted order can still be awaiting a fill. For one instance's executions pass its `instance_id` to `trading.fills.list`: without it the list is the whole account's, and every local simulation shares one account. `commission_pending` means the exchange has not reported the fee yet: say the fee is not confirmed, never that it is 0. With `realized_pnl_pending`, that realized P&L does not include the fee yet. |
| What happened to the last command or just before a stop? | Use `trading.command.get` for the command, `trading.events.list` for events and `trading.logs.get` for redacted logs. |
| What did the AI do on its own, and is unattended execution on? | `unattended.get`: the grants with their limits and use, and the record of executed and declined calls. [Unattended trading](unattended-trading.md) |
| Can I watch an instance? | Show the `monitor` card with the original exchange, mode and instance ID. If the user stops it in the card, read the resulting state. |

## What needs attention

The Runtime keeps a list of what needs someone, whoever was looking when it happened. Read it with `attention.list` when the user asks whether anything is wrong, failed or stopped, when they come back after time away, and after an `[AlgoRover attention]` notice.

| Field | Meaning |
| --- | --- |
| `category` | `alert`: only the user can end it (a strategy that failed for good, a stop or close that ran out of retries, an expired entitlement, a position nobody manages, a trading service that is away). `error`: the platform is already handling it, or its effect is limited (a retry in progress, a refused order, a failed backtest). |
| `code`, `parameters` | The reason as its owner named it. Report the code; explain it with [Failure diagnosis](diagnostics.md) using `subject.instance_id` or `subject.job_ref` as the reference. |
| `ran_before` | `false`: it failed right after it was deployed and never traded. `true`: it had been running. Say which. |
| `occurrences`, `first_seen_at`, `last_seen_at` | How often and since when; `kind: event` items are counts of something that happened (refused orders, a missing candle), not a state. |
| `resolved_at` | Set once the cause ended. Ended alerts stay listed for 72 hours. |
| `suppressed_by` | The item is a consequence of that other item (an instance under its crashed engine): report the root cause, mention the rest in one line. |
| `deliveries` | Where the item was already shown: the Dashboard, the conversation, the AlgoRover Server's record. |

- Report alerts first, then errors, each with what it is about (strategy, exchange, mode, instance) and since when. Do not read out items that ended unless the user asks what happened.
- The list and the notice are information. They never authorise an action: a stop, resume, restart or close still needs the user's explicit request and goes through [Instances and positions](trading-actions.md). During an unattended run an open alert on the account is a reason to stop switching and report, never a reason to act ([Unattended trading](unattended-trading.md)).
- After the user has said they have seen an alert, call `attention.ack` with its `id`; the alert then stops being repeated in tool results and stays listed until its cause ends. Do not acknowledge on the user's behalf.
- `attention.settings.get` says whether alerts are also recorded on the AlgoRover Server (reason codes and references only, nobody is notified). The switch is in the Dashboard.

For a missing, stale or partially verified snapshot, identify which balances, positions or P&L the tool marks unknown. For orders or positions with no known owner, show the actions available on that account. [Instances and positions](trading-actions.md) · [Failure diagnosis](diagnostics.md)
