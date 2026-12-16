"""Supply TENCENTCLOUD_TOKEN to pinned Python MCP servers that omit it.

The official mcp-server-cvm, mcp-server-tat and mcp-server-as releases call
tencentcloud.common.credential.Credential(secret_id, secret_key) without the
optional token argument. Tencent Cloud STS credentials are rejected without
their session token. This compatibility hook only fills in the token when the
caller did not pass one explicitly; explicit arguments and non-STS operation
remain unchanged.
"""

import os

try:
    from tencentcloud.common import credential as _tencentcloud_credential

    _OriginalCredential = _tencentcloud_credential.Credential

    class _TokenAwareCredential(_OriginalCredential):
        def __init__(self, secret_id, secret_key, token=None):
            if token is None:
                token = os.environ.get("TENCENTCLOUD_TOKEN") or None
            super().__init__(secret_id, secret_key, token)

    _TokenAwareCredential.__name__ = "Credential"
    _TokenAwareCredential.__qualname__ = "Credential"
    _tencentcloud_credential.Credential = _TokenAwareCredential
except ImportError:
    # Only Python MCP environments with the Tencent Cloud SDK are affected.
    pass
