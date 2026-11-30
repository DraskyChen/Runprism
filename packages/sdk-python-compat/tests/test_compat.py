import importlib
import warnings

from runprism import Attr, __version__
from runprism.attributes import redact


def test_legacy_module_reexports_runprism() -> None:
    with warnings.catch_warnings(record=True) as caught:
        warnings.simplefilter("always")
        agent_ops = importlib.import_module("agent_ops")
        assert agent_ops.__version__ == __version__

    assert Attr.AGENT_SPAN_TYPE == "agent.span.type"
    assert redact("sk-secret12345") == "[REDACTED_API_KEY]"
    assert any(item.category is DeprecationWarning for item in caught)
