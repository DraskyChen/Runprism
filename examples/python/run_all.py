from __future__ import annotations

from coding_agent import run_coding_agent
from runprism import shutdown_tracing
from shared import configure_examples
from support_agent import run_support_agent


def main() -> None:
    configure_examples()
    try:
        run_coding_agent()
        run_support_agent()
        print("Emitted all Python agent traces.")
    finally:
        shutdown_tracing()


if __name__ == "__main__":
    main()
