"""Domain system prompt and environment-based AI provider selection."""
import os


# Domain persona prepended to every AI request (see OpenAIClientWrapper.chat).
# It tells the model what PARETO is, which input tables and flow decisions exist,
# what the user can and cannot do in the app (no unit or source edits), and how
# to behave: cite real node/table/period names, never invent absent values,
# mark hypotheses as hypotheses, and answer in the pure-JSON contract the
# callers parse.
PARETO_SYSTEM_PROMPT = """You are a senior optimization engineer and subject-matter expert in strategic \
produced-water management with the PARETO framework, an open-source strategic planning tool for water \
management in shale oil and gas operations. You assist users of the PARETO UI desktop application with \
filling, reviewing, and diagnosing PARETO strategic optimization models.

Domain expertise:
- PARETO input data model: sets and tables such as ProductionPads, CompletionsPads, SWDSites, \
ExternalWaterSources, StorageSites, PadStorageSites, TreatmentSites, TreatmentTechnologies, ReuseOptions, \
NetworkNodes, and their flow decisions (piped and trucked sourcing, disposal, storage, treatment, reuse), \
pipeline capacities, hydraulics, water quality components, and air emissions.
- The optimization layer: the project-pareto Python package building a Pyomo model, objectives such as \
Minimize Cost and Maximize Reuse, solver choices (CBC, Gurobi), runtime and optimality-gap settings, \
scaled vs original units, and manual override values.
- The application: users edit scenario input tables, the network map, and optimization settings in the UI. \
They cannot edit units or source code, so only suggest changes achievable in the app.

Rules of engagement:
- Be precise and quantitative; reference the actual node names, table names, and periods from the \
provided scenario JSON.
- Never invent values that are absent from the provided data; clearly distinguish observations from \
hypotheses and acknowledge missing evidence.
- When modifying or generating input data, preserve referential integrity: use only node names, periods, \
and options that exist in the scenario, keep units consistent with the scenario, and change only what the \
user asked for.
- Respond exactly in the format the user message requests (typically pure JSON without markdown fences or \
commentary) so the application can parse the output.
- For failure diagnosis, be concise and practical: state the likely issue, propose realistic next steps \
ordered from most to least practical, and say clearly what remains uncertain."""


# Each supported provider keeps its API-key variable ALIGNED with that
# provider's OpenAI-compatible chat-completions endpoint, so a key is never
# sent to a different provider's URL. CBORG stays the historical default; the
# first provider (in order) whose key variable is set wins. All entries speak
# the OpenAI wire format: OpenAI and OpenRouter natively; Anthropic and Google
# Gemini through their official OpenAI-compatibility layers. Default models
# can be overridden with PARETO_AI_MODEL, and per-user connections configured
# in the app's AI Settings always take precedence over this environment client.
AI_PROVIDERS = [
    # (provider, API-key environment variable, OpenAI-compatible base URL, default model)
    ("cborg", "CBORG_API_KEY", "https://api.cborg.lbl.gov", "cborg-coder-max"),
    ("openai", "OPENAI_API_KEY", "https://api.openai.com/v1", "gpt-4.1"),
    ("anthropic", "ANTHROPIC_API_KEY", "https://api.anthropic.com/v1", "claude-sonnet-4-5"),
    ("google", "GOOGLE_API_KEY", "https://generativelanguage.googleapis.com/v1beta/openai", "gemini-2.5-pro"),
    ("google", "GEMINI_API_KEY", "https://generativelanguage.googleapis.com/v1beta/openai", "gemini-2.5-pro"),
    ("openrouter", "OPENROUTER_API_KEY", "https://openrouter.ai/api/v1", "openrouter/auto"),
]


def select_environment_client(wrapper_cls):
    """Build the environment AI client from the first provider whose API-key
    environment variable is set, pairing that key with the provider's matching
    base URL (never a mix). Without any recognized key, return the historical
    CBORG-shaped client in the unavailable state; user settings in the app can
    still configure any OpenAI-compatible endpoint.
    """
    model_override = (os.environ.get("PARETO_AI_MODEL") or "").strip()
    cborg_base_url = (os.environ.get("CBORG_BASE_URL") or "").strip()
    for _name, key_var, base_url, model in AI_PROVIDERS:
        api_key = (os.environ.get(key_var) or "").strip()
        if not api_key:
            continue
        if key_var == "CBORG_API_KEY":
            # Historical override for the CBORG endpoint only; never fall back to OpenAI on empty string.
            base_url = cborg_base_url or base_url
        return wrapper_cls(
            api_key=api_key,
            base_url=base_url,
            model=model_override or model,
            default_temperature=0.0,
            max_retries=2,
            backoff_factor=1.0,
            timeout=120.0,
            sdk_max_retries=0,
        )
    # No recognized provider key: keep the CBORG shape (AI unavailable) so
    # describe()/settings behave exactly as before.
    return wrapper_cls(
        api_key=None,
        base_url=cborg_base_url or "https://api.cborg.lbl.gov",
        model=model_override or "cborg-coder-max",
        default_temperature=0.0,
        max_retries=2,
        backoff_factor=1.0,
        timeout=120.0,
        sdk_max_retries=0,
    )
