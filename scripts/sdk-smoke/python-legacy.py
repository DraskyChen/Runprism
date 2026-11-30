from __future__ import annotations

import importlib
import warnings

import runprism


def main() -> None:
    with warnings.catch_warnings(record=True) as caught:
        warnings.simplefilter("always")
        agent_ops = importlib.import_module("agent_ops")

    assert agent_ops.__version__ == runprism.__version__ == "0.2.0"
    assert agent_ops.configure_tracing is runprism.configure_tracing
    assert any(item.category is DeprecationWarning for item in caught)
    print(
        f"Python legacy SDK {agent_ops.__version__} compatibility smoke passed."
    )


if __name__ == "__main__":
    main()
