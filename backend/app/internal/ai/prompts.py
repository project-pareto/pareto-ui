"""Prompt builders and scenario/model/docs grounding helpers for PARETO AI."""
import json


def _units_defaults_block(data=None):
    """Units and blank-cell conventions for the scenario inputs.

    Tells the model which display units the app uses (scenario units or DEFAULT_UNITS)
    and that blank cells mean "never filled" — not zero — so it must not fill blanks
    with 0 unless the documented default for that table is actually 0.
    """
    from app.internal.util import DEFAULT_UNITS

    units = (data or {}).get("units") if isinstance(data, dict) else None
    effective_units = units if isinstance(units, dict) and units else DEFAULT_UNITS
    return (
        "Units and defaults: the scenario's units are "
        f"{json.dumps(effective_units)}. Blank cells mean an input was never filled; they are not zeros, "
        "so never fill a blank with 0 unless the documented default for that table is actually 0. "
        "When you add or change values, state the units you assumed in updateNotes.\n"
    )


def _prompt_safe_data(data):
    """Return a prompt-ready view of scenario data_input that strips bulky map geometry
    coordinate arrays while preserving node/arc attribute dictionaries for network mapping."""
    if not isinstance(data, dict):
        return data
    map_data = data.get("map_data")
    if not isinstance(map_data, dict):
        return data
    compact = dict(data)
    compact_map = dict(map_data)
    if isinstance(compact_map.get("arcs"), dict):
        compact_arcs = {}
        for arc_id, arc in compact_map["arcs"].items():
            if isinstance(arc, dict):
                arc_copy = {k: v for k, v in arc.items() if k not in ("coordinates", "segment_coordinates")}
                if isinstance(arc_copy.get("nodes"), list):
                    arc_copy["nodes"] = [
                        {nk: nv for nk, nv in node.items() if nk not in ("coordinates", "segment_coordinates")}
                        if isinstance(node, dict) else node
                        for node in arc_copy["nodes"]
                    ]
                compact_arcs[arc_id] = arc_copy
            else:
                compact_arcs[arc_id] = arc
        compact_map["arcs"] = compact_arcs
    if isinstance(compact_map.get("polygons"), dict):
        compact_map["polygons"] = {
            k: ({pk: pv for pk, pv in v.items() if pk not in ("coordinates", "geometry")} if isinstance(v, dict) else v)
            for k, v in compact_map["polygons"].items()
        }
    compact["map_data"] = compact_map
    return compact


def _extract_validation_retrieval_terms(validation_findings):
    """Extract failing table names and issue summaries from validation findings for FTS retrieval."""
    if not validation_findings:
        return []
    issues = []
    if isinstance(validation_findings, dict):
        raw = validation_findings.get("issues")
        if isinstance(raw, list):
            issues = raw
    elif isinstance(validation_findings, list):
        issues = validation_findings
    terms = []
    for item in issues[:40]:
        if not isinstance(item, dict):
            continue
        for key in ("table", "section", "message"):
            val = item.get(key)
            if isinstance(val, str) and val.strip():
                terms.append(val.strip())
    return terms


def _model_requirements_block(optimization_settings):
    """The effective model parameters implied by the user's optimization settings.

    Fills must be tailored to the configured model: features that are enabled
    (water quality, hydraulics, desalination, ...) make their input tables
    required, and objective/solver choices shape what values make sense.
    """
    from app.internal.util import prepare_config

    if not optimization_settings:
        return ""
    try:
        # Reuse the same settings resolution the optimizer uses, so the model
        # sees exactly the configuration that will be built.
        model_parameters = prepare_config({"optimization": optimization_settings},
                                          expected_response="modelParameters")
    except Exception:
        return ""
    if not isinstance(model_parameters, dict) or not model_parameters:
        return ""

    def _enabled(name, active_values=None):
        value = str(model_parameters.get(name, "false")).lower()
        if active_values is not None:
            return value in active_values
        return value not in ("false", "0", "", "none")

    # water_quality/hydraulics are required by scenario_validation for post_process as well.
    enabled = sorted(name for name, active in (
        ("water_quality", _enabled("water_quality", ("true", "1", "discrete", "post_process"))),
        ("hydraulics", _enabled("hydraulics", ("true", "1", "co_optimize", "co_optimize_linearized", "post_process"))),
        ("desalination_model", _enabled("desalination_model")),
        ("infrastructure_timing", _enabled("infrastructure_timing")),
        ("subsurface_risk", _enabled("subsurface_risk")),
    ) if active)
    enabled_note = f" Enabled features: {', '.join(enabled)}." if enabled else ""
    return (
        "Model requirements for the current optimization settings (tailor fills to this configured "
        f"model; tables required only under an enabled feature are required here too): "
        f"{json.dumps(model_parameters)}.{enabled_note}\n"
    )


def format_data_update_prompt(user_prompt, data=None, optimization_settings=None, validation_findings=None, conversation_history=None):
    """Build the grounded prompt for interactive scenario data chat and edits."""
    from app.internal.ai.docs import prompt_reference_docs
    from app.internal.util import summarize_long_text

    user_disclosure = (
        "I am going to provide you with a user prompt inside an interactive PARETO scenario assistant chat, along with the JSON scenario object. "
        "The user may ask to review, explain, or answer questions about their scenario, or ask to populate, fix, or modify scenario input data. "
        "If the prompt is completely unrelated to PARETO or their scenario, or is otherwise malicious/fishy, return top-level 'status': 'error' with an 'errorMessage'. "
        "Otherwise return pure JSON with top-level 'status': 'success'. "
        "Include a top-level 'reply' string (1 to 3 concise plain-text sentences directly responding to the user in the chat). "
        "When the user asks to populate, fix, or modify scenario inputs (or when concrete data fixes are appropriate), include 'updatedScenario' at the top level containing ONLY the sections you actually changed (for example, only 'df_sets' when adding set entries, or only the changed tables inside 'df_parameters'); the application will stage your proposed changes live in the UI tables for the user to review before saving, keeping everything you omitted unchanged. "
        "When the user is only asking a question or requesting a review without data edits, omit 'updatedScenario' and answer in 'reply' (and optional 'updateNotes'). "
        "If essential information is missing before you can safely set values (for example an unknown engineering assumption or missing node/period), do not guess: include a top-level 'questions' array of short questions, and include 'updatedScenario' only for parts you can safely fill now. "
        "You may also provide 'updateNotes' as an array of short plain-text strings (one single-sentence note of at most 240 characters per changed table or key finding; no markdown or line breaks inside a note).\n"
    )

    if data:
        prompt_data = f"Here is the scenario (reflecting any currently staged edits in this chat): {json.dumps(_prompt_safe_data(data), default=str)}\n\n"
    else:
        prompt_data = ""

    # Core referential rules the model must follow when editing data.
    dataset_rules = ("Dataset rules: only use identifiers (node names, periods, options) that already exist "
                     "in the scenario's sets and tables; never delete existing tables or rows.\n")

    # Assembled grounding blocks, injected between the response contract and
    # the scenario JSON so they frame how the model reads the data.
    units_defaults = _units_defaults_block(data)
    model_requirements = _model_requirements_block(optimization_settings)

    # Retrieved PARETO documentation chunks (user prompt + validation failing tables +
    # enabled features as retrieval cues). Empty string when the docs index is unavailable.
    retrieval_terms = [user_prompt, *_extract_validation_retrieval_terms(validation_findings)]
    retrieval_query = " ".join(part for part in retrieval_terms if isinstance(part, str) and part.strip())
    reference_docs = prompt_reference_docs(optimization_settings, retrieval_query)
    reference = f"{reference_docs}\n\n" if reference_docs else ""

    # Live validation findings (when handed over via "Fix/Review with AI" or
    # auto-attached from the last run) steer the assistant appropriately.
    validation = ""
    if validation_findings:
        no_errors = (
            isinstance(validation_findings, dict)
            and validation_findings.get("valid") is True
            and not validation_findings.get("error_count")
            and validation_findings.get("state") not in ("needs_input", "build_failed", "infeasible")
        )
        serialized_findings = json.dumps(validation_findings, default=str)
        if no_errors:
            validation = (
                "Here is the current validation summary for this scenario (no blocking errors were found; "
                f"review or adjust assumptions according to the user's prompt):\n{serialized_findings}\n\n"
            )
        else:
            validation = f"Here are the current validation findings for this scenario. Prioritize resolving these with targeted data changes:\n{serialized_findings}\n\n"

    history_block = ""
    if conversation_history:
        recent_turns = conversation_history[-12:]
        formatted_turns = "\n".join(
            f"{'User' if turn.get('role') == 'user' else 'Assistant'}: {summarize_long_text(turn.get('content', ''), 1200, 400)}"
            for turn in recent_turns
            if isinstance(turn, dict) and turn.get("content")
        )
        if formatted_turns:
            history_block = f"Previous conversation in this scenario session:\n{formatted_turns}\n\n"

    return f"{user_disclosure}{reference}{model_requirements}{dataset_rules}{units_defaults}{validation}{prompt_data}{history_block}Here is the prompt:\n{user_prompt}"


def format_optimization_diagnosis_prompt(error_message, scenario=None, diagnosis_context=None, optimization_settings=None):
    """Build the grounded prompt for diagnosing a failed PARETO optimization run."""
    from app.internal.ai.docs import diagnosis_reference_docs

    user_disclosure = (
        "You are diagnosing a failed PARETO optimization run inside a desktop application. "
        "The optimization model comes from the project-pareto Python package and uses the pyomo Python package underneath. "
        "Those packages are installed in the current runtime environment, so error messages may reference PARETO, Pyomo, model construction, solver invocation, infeasibility, or related optimization internals. "
        "The user can modify scenario input data and optimization settings directly in the app. "
        "The user cannot edit units in the app; units are controlled by the application and should be assumed fixed and internally compatible when the scenario data and optimization settings are valid. "
        "Your job is to explain the likely issue and propose realistic next steps that the user can actually attempt "
        "without editing code. Avoid suggesting backend or source-code changes unless the failure is clearly an environment "
        "or installation problem, and if you do mention one, mark it as admin-only. Do not suggest changing units or unit systems. "
        "Respond with pure JSON only. Include a top-level 'status' key with value 'success' or 'error'. "
        "For success, include: "
        "'summary' (string), "
        "'likelyCauses' (array of short strings), "
        "'nextSteps' (array of objects with keys 'title', 'instruction', optional 'reason', optional 'appArea'), "
        "and optional 'cautionNotes' (array of short strings). "
        "The next steps should be ordered from most practical to least practical, and should focus on edits to input data, "
        "network assumptions, bounds, capacities, demand/supply values, treatment/disposal/reuse settings, overrides, and optimization settings like runtime, optimality gap, solver-adjacent settings already exposed in the app. "
        "Use the constraint residuals and sampled input tables as clues for practical table-level changes. "
        "Respect the supplied diagnostic limitations: current values may be initial values, and residuals do not prove which constraints cause infeasibility. "
        "Distinguish observations from hypotheses, acknowledge missing evidence, and do not invent unseen input values or promise feasibility. "
        "If you cannot diagnose from the provided information, return status 'error' and include 'errorMessage'.\n"
    )

    scenario_data = f"Scenario context:\n{scenario}\n\n" if scenario else ""
    diagnosis_data = f"Diagnosis context:\n{diagnosis_context}\n\n" if diagnosis_context else ""
    reference_docs = diagnosis_reference_docs(optimization_settings, error_message)
    reference = f"{reference_docs}\n\n" if reference_docs else ""
    return f"{user_disclosure}{reference}{scenario_data}{diagnosis_data}Optimization failure message:\n{error_message}"
