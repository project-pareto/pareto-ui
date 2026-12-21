"""Key validation and log secret-redaction helpers for AI configuration."""
import logging
import re


_SECRET_PATTERNS = (
    (re.compile(r"(Bearer\s+)[^\s'\"\\,;}{]{8,}", re.IGNORECASE), r"\1[REDACTED]"),
    (re.compile(r"\bsk-[A-Za-z0-9_\-]{12,}"), "[REDACTED]"),
    (re.compile(r"\bAIza[0-9A-Za-z_\-]{20,}"), "[REDACTED]"),
    (re.compile(r"(['\"]?api_key['\"]?\s*[:=]\s*['\"]?)([^'\",\s}]+)", re.IGNORECASE), r"\1[REDACTED]"),
)


def _redact_secrets(text):
    for pattern, repl in _SECRET_PATTERNS:
        text = pattern.sub(repl, text)
    return text


def install_secret_redaction_factory():
    """Wrap the stdlib LogRecord factory so child loggers redact secret tokens."""
    current_factory = logging.getLogRecordFactory()
    if getattr(current_factory, "_pareto_secret_redacting", False):
        return

    def redacting_factory(*args, **kwargs):
        record = current_factory(*args, **kwargs)
        orig_get_message = record.getMessage

        def get_message():
            return _redact_secrets(orig_get_message())

        record.getMessage = get_message
        return record

    redacting_factory._pareto_secret_redacting = True
    logging.setLogRecordFactory(redacting_factory)

    if not getattr(logging.Formatter.formatException, "_pareto_secret_redacting", False):
        orig_format_exception = logging.Formatter.formatException

        def redacting_format_exception(self, ei):
            return _redact_secrets(orig_format_exception(self, ei))

        redacting_format_exception._pareto_secret_redacting = True
        logging.Formatter.formatException = redacting_format_exception


_KNOWN_PROVIDER_HOSTS = frozenset({
    "api.openai.com",
    "api.anthropic.com",
    "generativelanguage.googleapis.com",
    "openrouter.ai",
    "api.cborg.lbl.gov",
})


def validate_key_for_endpoint(key, hostname, error_cls=ValueError):
    """Strip Bearer prefix, validate printable ASCII/length, and catch provider-host mismatches."""
    if key.lower().startswith("bearer "):
        key = key[7:].strip()
    if not key or len(key) > 512 or any(ch.isspace() or ord(ch) < 32 or ord(ch) > 126 for ch in key):
        raise error_cls("Enter a valid API key without spaces or line breaks.")
    host = (hostname or "").lower()
    if host in _KNOWN_PROVIDER_HOSTS:
        if key.startswith("sk-ant-") and host != "api.anthropic.com":
            raise error_cls(
                "This looks like an Anthropic API key (sk-ant-...), which does not match the selected API base URL."
            )
        if key.startswith("sk-or-") and host != "openrouter.ai":
            raise error_cls(
                "This looks like an OpenRouter API key (sk-or-...), which does not match the selected API base URL."
            )
        if key.startswith("AIza") and host != "generativelanguage.googleapis.com":
            raise error_cls(
                "This looks like a Google Gemini API key (AIza...), which does not match the selected API base URL."
            )
        if key.startswith("sk-proj-") and host != "api.openai.com":
            raise error_cls(
                "This looks like an OpenAI API key (sk-proj-...), which does not match the selected API base URL."
            )
    return key
