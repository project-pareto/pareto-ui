"""
openai_client_wrapper.py

A small wrapper around the OpenAI Python client that:
- encapsulates client creation
- provides methods to prompt the model
- stores chat history
- offers retry/backoff and basic streaming callback support
- allows model / api key swapping and saving/loading history

"""

import os
import threading
import time
import json
from typing import List, Optional, Dict, Callable, Any
from urllib.parse import urlsplit
from dotenv import load_dotenv
import openai

from app.internal.ai.providers import (
    AI_PROVIDERS,
    PARETO_SYSTEM_PROMPT,
    select_environment_client as _select_environment_client,
)

load_dotenv()


class OpenAIClientWrapper:
    def __init__(
        self,
        api_key: Optional[str] = None,
        base_url: Optional[str] = None,
        model: str = "cborg-coder-max",
        default_temperature: float = 0.0,
        max_retries: int = 3,
        backoff_factor: float = 1.0,
        system_prompt: Optional[str] = PARETO_SYSTEM_PROMPT,
        timeout: Optional[float] = None,
        sdk_max_retries: Optional[int] = None,
    ):
        """
        Create the wrapper.

        Args:
            api_key: API key string. If None, will use environment variable 'CBORG_API_KEY'.
            base_url: custom base_url for the OpenAI-compatible API (e.g., 'https://api.cborg.lbl.gov').
            model: default model to use for completions.
            default_temperature: default temperature for calls.
            max_retries: number of retries for transient errors.
            backoff_factor: multiplier for exponential backoff (seconds).
            system_prompt: system message prepended to every request; None disables it.
        """
        if api_key is None:
            host = (urlsplit(base_url).hostname or "").lower() if base_url else ""
            if not base_url or host in ("api.openai.com", "openai.com"):
                api_key = os.environ.get("OPENAI_API_KEY")
            else:
                cborg_host = (urlsplit((os.environ.get("CBORG_BASE_URL") or "").strip()).hostname or "").lower()
                if host == "api.cborg.lbl.gov" or (cborg_host and host == cborg_host):
                    api_key = os.environ.get("CBORG_API_KEY")

        self.api_key = api_key.strip() if api_key else None
        self.base_url = base_url
        self.timeout = timeout
        self.sdk_max_retries = sdk_max_retries
        self.client = None
        if self.api_key:
            client_kwargs = {"api_key": self.api_key}
            if base_url:
                client_kwargs["base_url"] = base_url
            if timeout is not None:
                client_kwargs["timeout"] = timeout
            if sdk_max_retries is not None:
                client_kwargs["max_retries"] = sdk_max_retries
            self.client = openai.OpenAI(**client_kwargs)
        self.model = model
        self.default_temperature = default_temperature
        self.max_retries = max_retries
        self.backoff_factor = backoff_factor
        self.system_prompt = system_prompt

        # chat history (list of message dicts as expected by OpenAI chat API)
        # Example: {"role": "system", "content": "..."}
        self.history: List[Dict[str, str]] = []
        self._lock = threading.RLock()

    # -------------------------
    # History management
    # -------------------------
    def add_message_to_history(self, role: str, content: str) -> None:
        """Append a message to the conversation history."""
        with self._lock:
            self.history.append({"role": role, "content": content})

    def clear_history(self) -> None:
        """Clear conversation history."""
        with self._lock:
            self.history = []

    def save_history(self, path: str) -> None:
        """Save history to a JSON file."""
        with self._lock:
            snapshot = list(self.history)
        with open(path, "w", encoding="utf-8") as fh:
            json.dump(snapshot, fh, ensure_ascii=False, indent=2)

    def load_history(self, path: str) -> None:
        """Load history from a JSON file (overwrites current history)."""
        with open(path, "r", encoding="utf-8") as fh:
            loaded = json.load(fh)
        with self._lock:
            self.history = loaded

    # -------------------------
    # Model / Key helpers
    # -------------------------
    def set_model(self, model_name: str) -> None:
        """Change the model to use for subsequent calls."""
        self.model = model_name

    def set_system_prompt(self, system_prompt: Optional[str]) -> None:
        """Change the system prompt prepended to every request; None disables it."""
        self.system_prompt = system_prompt

    def set_api_key(self, api_key: Optional[str], base_url: Optional[str] = None) -> None:
        """Change API key (reinitializes underlying client)."""
        self.api_key = api_key.strip() if api_key else None
        if base_url is not None:
            self.base_url = base_url
        if not self.api_key:
            self.client = None
            return
        kwargs = {"api_key": self.api_key}
        if self.base_url:
            kwargs["base_url"] = self.base_url
        if self.timeout is not None:
            kwargs["timeout"] = self.timeout
        if self.sdk_max_retries is not None:
            kwargs["max_retries"] = self.sdk_max_retries
        self.client = openai.OpenAI(**kwargs)

    def is_available(self) -> bool:
        """Return True if the client is configured with an API key."""
        return self.client is not None

    # -------------------------
    # Core call logic
    # -------------------------
    _NON_RETRYABLE_ERRORS = (
        openai.AuthenticationError,
        openai.BadRequestError,
        openai.PermissionDeniedError,
        openai.NotFoundError,
        openai.UnprocessableEntityError,
        openai.APITimeoutError,
    )

    def _call_with_retries(self, payload_fn: Callable[[], Any]) -> Any:
        """Helper that runs payload_fn with simple retry/backoff on transient exceptions."""
        attempt = 0
        while True:
            try:
                return payload_fn()
            except self._NON_RETRYABLE_ERRORS:
                raise
            except Exception:
                attempt += 1
                if attempt > self.max_retries:
                    raise
                sleep_for = self.backoff_factor * (2 ** (attempt - 1))
                # small jitter
                jitter = min(1.0, sleep_for * 0.1)
                time.sleep(sleep_for + jitter)

    def chat(
        self,
        prompt: Optional[str] = None,
        messages: Optional[List[Dict[str, str]]] = None,
        temperature: Optional[float] = None,
        max_tokens: Optional[int] = None,
        add_to_history: bool = True,
        stream: bool = False,
        stream_callback: Optional[Callable[[str], None]] = None,
    ) -> str:
        """
        Send a prompt (or messages) to the model and return the assistant's text content.

        Args:
            prompt: a single-user prompt string. If provided, it will be appended to messages.
            messages: fully-formed list of message dicts (role/content). If not provided, uses history.
            temperature: override default temperature for this call.
            max_tokens: optional max_tokens to pass.
            add_to_history: whether to append the user prompt and assistant response to history.
            stream: if True, try to stream results and call stream_callback for each chunk.
            stream_callback: function called with each text chunk when stream=True.

        Returns:
            assistant response string (concatenated if streaming).
        """
        if not self.is_available():
            raise RuntimeError("AI client is not configured; set an API key first.")

        if temperature is None:
            temperature = self.default_temperature

        # Build messages list: priority order -- explicit messages param, else history + prompt
        if messages is not None:
            request_messages = [m.copy() for m in messages]
        else:
            with self._lock:
                request_messages = [m.copy() for m in self.history]

        if prompt is not None:
            request_messages.append({"role": "user", "content": prompt})

        # Prepend the configured system prompt unless one is already present
        if self.system_prompt and (not request_messages or request_messages[0].get("role") != "system"):
            request_messages = [{"role": "system", "content": self.system_prompt}] + request_messages

        # use the client to call the chat completions endpoint
        def payload():
            create_kwargs = {
                "model": self.model,
                "messages": request_messages,
                "temperature": temperature,
            }
            if max_tokens is not None:
                create_kwargs["max_tokens"] = max_tokens

            # If streaming is requested, rely on the SDK's stream behavior (if supported)
            # Note, this is untested
            if stream:
                # SDK usually returns an iterator when stream=True; iterate and collect text
                create_kwargs["stream"] = True
                iterator = self.client.chat.completions.create(**create_kwargs)
                # Some SDKs yield events with 'choices' containing 'delta' or 'message' pieces.
                # We'll attempt to handle a few common patterns robustly.
                full_text = ""
                for event in iterator:
                    # event may be dict-like; try to extract incremental content
                    try:
                        # Newer SDK: event.choices[0].delta.content or event.choices[0].message.content
                        choices = getattr(event, "choices", None) or event.get("choices", None)
                        if choices:
                            # get the most recent choice piece
                            piece = choices[0]
                            # delta form
                            if isinstance(piece, dict):
                                delta = piece.get("delta", {})
                                chunk = delta.get("content")
                                if not chunk:
                                    # older variant
                                    message = piece.get("message", {})
                                    chunk = message.get("content")
                            else:
                                # try attribute access
                                delta = getattr(piece, "delta", None)
                                if delta:
                                    chunk = getattr(delta, "content", None)
                                else:
                                    message = getattr(piece, "message", None)
                                    chunk = getattr(message, "content", None) if message else None
                            if chunk:
                                full_text += chunk
                                if stream_callback:
                                    stream_callback(chunk)
                    except Exception:
                        # best-effort: if event itself is a str, append
                        try:
                            if isinstance(event, str):
                                full_text += event
                                if stream_callback:
                                    stream_callback(event)
                        except Exception:
                            pass
                return full_text
            else:
                # Non-streaming
                resp = self.client.chat.completions.create(**create_kwargs)
                # Accessing last choice
                # Support both dict-like and attribute-like responses
                choices = resp.get("choices") if isinstance(resp, dict) else getattr(resp, "choices", None)
                if not choices:
                    return ""
                last_choice = choices[-1]
                if isinstance(last_choice, dict):
                    return last_choice.get("message", {}).get("content", "") or ""
                message = getattr(last_choice, "message", None)
                return (getattr(message, "content", None) if message else "") or ""

        assistant_text = self._call_with_retries(payload)

        # Optionally update history
        if add_to_history:
            with self._lock:
                if prompt is not None:
                    # append the user message we sent
                    self.add_message_to_history("user", prompt)
                # append assistant response
                self.add_message_to_history("assistant", assistant_text)

        return assistant_text

    # A function for one-off prompts
    def prompt(
        self,
        text: str,
        temperature: Optional[float] = None,
        max_tokens: Optional[int] = None,
        **kwargs,
    ) -> str:
        """
        Convenience method to send a simple user prompt and get the response.
        Same args as `chat` but takes a single text string.
        """
        return self.chat(prompt=text, temperature=temperature, max_tokens=max_tokens, **kwargs)
        

def select_environment_client():
    return _select_environment_client(OpenAIClientWrapper)


# The app-wide environment client (see ai/configuration.py, which imports this
# as `environment_client`). The variable keeps the historical name `cborg` for
# import compatibility; it now resolves to whichever provider's key is present,
# with the aligned endpoint and default model.
cborg = select_environment_client()
