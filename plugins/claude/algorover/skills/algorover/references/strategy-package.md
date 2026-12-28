# Strategy package

What the draft of a new custom strategy holds. Read it before writing one ([Custom
strategies](custom-strategies.md#a-new-strategy)). The blank draft is a working example of
everything here: read its files first, keep what does not concern the rule, and send whole files
back.

## Files

| File | Holds |
| --- | --- |
| `__init__.py` | Exports exactly one `Strategy` subclass and exactly one `StrategyConfig` subclass, both defined in the package |
| `strategy.py` | The strategy; more `.py` files may stand beside it |
| `configs/default.json` | The preset; other presets are other `configs/<name>.json` files |
| `marketplace.json` | `name`, `summary`, `description` and `parameter_definitions` |

These four are required. Nothing else is kept except `LICENSE`: no data files, no notebooks, no
`test_*.py`, no other folders than Python modules and `configs`. Limits: 200 KB per file, 200 files,
10 MB together. Import the package's own modules relatively (`from .rules import ...`). Use only the
Python standard library and what the Runtime ships (`nautilus_trader`, `algorover_backtest_core`,
`numpy`, `pandas`); nothing can be installed for a strategy. The code reads no files, opens no
network connections and holds no keys.

## strategy.py

- Put the rule in `_signal(bar)`: it runs once per closed bar, for past bars too, and answers the
  position to hold (1 long, -1 short, 0 none, `None` to keep what is held). Create indicators in
  `__init__`, answer `None` until they are ready, and reset them in `on_reset`.
- Keep the order path (`_move`, `_quantity`, `_has_pending`, `on_position_closed`) unless the rule
  needs another one (scaling in, stops, several markets). Then still take every opening size from
  `_quantity`'s calculation, close with `reduce_only`, and never open while an order is pending: the
  panel's starting balance and leverage and the risk limits act through these.
- A signal uses closed bars only. Never use a value from a later bar, and never the current bar's
  high or low as if it were known before its close.
- Every number the user may want to change is a field of the config class, not a constant in the
  code.

## configs/default.json

- `strategy` holds the config class's fields. A bar type is
  `<instrument_id>-<step>-<aggregation>-<price type>-<source>`, e.g.
  `BTCUSDT-PERP.BINANCE-1-HOUR-LAST-EXTERNAL`.
- `backtest` holds `days`, one `markets` entry per instrument and bar type the strategy uses, and
  one `venues` entry for the exchange. The two parts must name the same markets, and a preset trades
  exactly one exchange.
- To move the blank preset to another symbol or timeframe, use `custom_strategy.draft.market`; it
  changes both parts together.
- `initial_capital` and the venue's `starting_balance` agree, and `leverage` and its
  `default_leverage`. Start at leverage 1 and a modest `order_fraction` unless the user asked
  otherwise. `warmup_days` covers the longest indicator.

## marketplace.json

- `name` is the strategy's name; renaming the strategy later does not change it, and AlgoRover shows
  the custom strategy's own name. Write `summary` (one line) and `description` (what it does, when it
  enters and exits, its main risk) in the user's language, without promising returns.
- One `parameter_definitions` entry per field of `strategy`: `name`, `path` (`strategy.<name>`),
  `value_type` (`integer`, `number`, `boolean`, `string`, `array`), and where useful `unit` and a
  short `description`.

## Before saying it is done

A commit proves that the package loads and its presets fit, not that the rule is right. Run a
backtest when the user agrees, and read its result: no trades at all usually means a warm-up, a
condition or an order size that never passes. Report the numbers the tool returned and do not tune
parameters to a better past without saying so.
