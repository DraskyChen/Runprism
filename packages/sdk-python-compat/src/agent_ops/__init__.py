import warnings

from runprism import *  # noqa: F403

warnings.warn(
    "agent_ops is deprecated; import from runprism instead.",
    DeprecationWarning,
    stacklevel=2,
)
