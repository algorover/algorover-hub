# Deploying a strategy to a demo or live account

Trading runs as strategy instances in the local trading service. Demo and live are separate
trading accounts selected by `mode` and `venue`; demo can place orders in an exchange test
account and never implies live.

Deploying is always two-stage. `trading.instance.prepare` validates and freezes the strategy,
configuration and venue for ten minutes. `trading.instance.start` requires the attended
confirmation bound to that exact `prepared_ref`. Never turn a generic “yes” into
authorization and never place credentials in model arguments or prose.

On a trading account the user gave an AI unattended execution grant, `trading.instance.start`
runs in the call and answers `completed`, `failed` or `unknown` with no card; prepare is still
required. [Unattended trading](unattended-trading.md)

Trading accounts (one per exchange and mode, each with its own API key) run side by side: a
deployment to one never waits for, stops or changes another, and each account still runs one
instance. Every account that trades holds its own process, so before a deployment read
`trading.service.status`: when `memory.low` is true, tell the user how much memory is free and
that the system may end a strategy process if it runs out, then deploy if they still want to
(nothing is refused).

A cross-exchange (cross-venue) strategy trades several exchanges at once. It runs as one
strategy group, one leg per exchange in that exchange's own account, and is deployed, stopped,
resumed and deleted as a group from the Dashboard only: in chat, `trading.instance.prepare` answers
`cross_venue_dashboard_only` for it. Say so and offer to open the Dashboard (`dashboard.open`);
do not try another exchange or mode instead. Its legs appear in each account's state as
instances carrying `leg.group_id`; stopping, resuming or deleting one leg on its own is refused with
`group_member`.

## Steps

Identify the exchange, mode, installed strategy version and configuration. A `demo` account can place orders in the exchange’s test environment. A `live` account uses separate credentials. The user’s choice applies only to the selected account and mode.

1. Read `trading.service.status` and the target account’s state. Each exchange and mode has its own account and can run one strategy instance at a time. Other accounts run independently. If `memory.low` is set, report the free memory and explain that the system may terminate the strategy process if memory runs out. Let the user decide whether to proceed.
2. Check the installed version, configured exchange, instruments, adapter support for the mode, credentials and strategy entitlement. Resolve any blockers reported by the account preflight. Take the parameters and package identity from the current strategy configuration. [Accounts and connections](accounts.md) · [Strategy settings](strategy-configuration.md)
3. Call `trading.instance.prepare` to freeze this deployment’s target and settings. Keep the returned `prepared_ref`, which is valid for ten minutes. Prepare again if it expires or the user changes the account, version or configuration.
4. Pass that `prepared_ref` to `trading.instance.start`, as the only call of its execute. When it answers `input_required`, present the confirmation card from this execution; when the user confirms, the card submits the operation. Under a grant it answers with the outcome and there is no card. Read the instance state and events afterward.

An accepted start command can leave the instance pending. Report its actual state from `trading.state.get` or `trading.instance.get`. Show the `monitor` card if useful. To establish whether an order was placed or filled, read the corresponding account records. [Trading state](trading-monitoring.md)
