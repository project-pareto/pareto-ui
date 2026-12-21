"""AI scenario update sanitization, chat normalization, and failure diagnosis."""
from copy import deepcopy
import datetime
from functools import lru_cache
import json
import logging
import math
import re

from app.internal.optimization.model_diagnostics import DIAGNOSTIC_LIMITATION, build_diagnosis_context
from app.internal.scenarios.input_schema import (
    INDEX_HEADER_NAMES,
    NODE_SETS,
    OPTION_SETS,
    RESERVED_PARAMETER_NAMES_LOWER,
    dimension_count,
    input_revision,
    is_scalar_parameter,
)
from app.internal.util import FormatOptimizationDiagnosisPrompt, FormatPrompt, summarize_long_text

_log = logging.getLogger(__name__)


@lru_cache(maxsize=1)
def _valid_parameter_tab_names():
    from app.internal.workbooks.reader import get_input_lists
    return frozenset(get_input_lists()[1])


def utc_timestamp():
    return datetime.datetime.now(datetime.UTC).isoformat().replace("+00:00", "Z")


def _is_valid_ai_cell(cell):
    """Match frontend decodeParameters cell contract: string | finite number | None (never bool)."""
    if cell is None or isinstance(cell, str):
        return True
    if isinstance(cell, bool):
        return False
    if isinstance(cell, (int, float)):
        return math.isfinite(cell)
    return False


def sanitize_ai_updated_scenario(original_data_input, updated_scenario):
    """Structural guard for AI scenario responses.

    The AI returns a partial patch containing only the sections, sets, or
    tables it changed, so absent tables in df_parameters and absent sets in
    df_sets mean "unchanged" and are preserved by the UI merge without
    snapshotting untouched tables. Entries that ARE present are checked for
    structural validity (table shape, equal column lengths, cell types, and
    key-aligned omitted columns) and top-level keys are checked against
    original_data_input. Returns (cleaned_scenario, guard_notes), or
    (None, notes) when the response is unusable.
    """
    notes = []
    if not isinstance(updated_scenario, dict):
        return None, ["The AI response was not a valid scenario object, so no updates were applied."]
    if "df_parameters" not in updated_scenario and isinstance(updated_scenario.get("data_input"), dict):
        updated_scenario = updated_scenario["data_input"]
    cleaned = deepcopy(updated_scenario)
    original = original_data_input if isinstance(original_data_input, dict) else {}
    original_params = original.get("df_parameters") or {}
    had_any_keys = bool(cleaned)
    if "df_parameters" in cleaned and cleaned["df_parameters"] is None:
        cleaned.pop("df_parameters", None)
        notes.append("AI guard: ignored empty df_parameters section.")
    params = cleaned.get("df_parameters")
    if params is not None and not isinstance(params, dict):
        return None, ["The AI response included an invalid df_parameters section, so no updates were applied."]

    if isinstance(params, dict):
        malformed = []
        unrecognized_tables = []
        restored_col_tables = []
        restored_row_tables = []
        valid_param_tabs = _valid_parameter_tab_names()
        for table in sorted(list(params.keys())):
            value = params[table]
            orig_table = original_params.get(table)
            if not isinstance(table, str) or table.lower() in RESERVED_PARAMETER_NAMES_LOWER:
                params.pop(table, None)
                malformed.append(str(table))
                continue
            if table not in original_params and table not in valid_param_tabs:
                params.pop(table, None)
                unrecognized_tables.append(table)
                continue
            if not isinstance(value, dict) or not value:
                params.pop(table, None)
                malformed.append(table)
                continue
            if is_scalar_parameter(table, value):
                if not all(_is_valid_ai_cell(c) for c in value.values()):
                    params.pop(table, None)
                    malformed.append(table)
                continue
            if any(
                not isinstance(col_vals, list) or not all(_is_valid_ai_cell(c) for c in col_vals)
                for col_vals in value.values()
            ) or len({len(col_vals) for col_vals in value.values()}) > 1:
                params.pop(table, None)
                malformed.append(table)
                continue
            if isinstance(orig_table, dict) and orig_table and not is_scalar_parameter(table, orig_table):
                orig_list_cols = {k: v for k, v in orig_table.items() if isinstance(v, list)}
                orig_lengths = {len(v) for v in orig_list_cols.values()}
                dropped_cols = [col for col in orig_list_cols if col not in value]
                if len(orig_lengths) == 1:
                    orig_len = next(iter(orig_lengths))
                    target_len = len(next(iter(value.values())))
                    orig_headers = list(orig_list_cols.keys())
                    if orig_headers and all(
                        str(h).split(".")[0].lower() in INDEX_HEADER_NAMES for h in orig_headers
                    ):
                        idx_cols = list(orig_headers)
                    else:
                        idx_cols = orig_headers[:dimension_count(orig_headers)]
                    reordered_cols = (
                        [c for c in value if c in orig_list_cols]
                        != [c for c in orig_list_cols if c in value]
                        or (not dropped_cols and list(value.keys())[:len(orig_headers)] != orig_headers)
                    )
                    if orig_len == 0:
                        if not (idx_cols and all(col in value for col in idx_cols)):
                            params.pop(table, None)
                            malformed.append(table)
                            continue
                        if dropped_cols or reordered_cols:
                            merged_cols = {}
                            for col in orig_list_cols:
                                merged_cols[col] = (
                                    deepcopy(value[col]) if col in value else [""] * target_len
                                )
                            for col in value:
                                if col not in merged_cols:
                                    merged_cols[col] = deepcopy(value[col])
                            params[table] = merged_cols
                            if dropped_cols:
                                restored_col_tables.append(table)
                        continue
                    if idx_cols and all(col in value for col in idx_cols):
                        orig_keys = [tuple(orig_list_cols[c][r] for c in idx_cols) for r in range(orig_len)]
                        target_keys = [tuple(value[c][r] for c in idx_cols) for r in range(target_len)]
                        if len(set(orig_keys)) == orig_len:
                            if len(set(target_keys)) != target_len:
                                params.pop(table, None)
                                malformed.append(table)
                                continue
                            target_key_set = set(target_keys)
                            missing_orig_indices = [
                                idx for idx, k in enumerate(orig_keys) if k not in target_key_set
                            ]
                            if dropped_cols or missing_orig_indices or reordered_cols:
                                orig_index_by_key = {k: idx for idx, k in enumerate(orig_keys)}
                                merged_cols = {}
                                for col in orig_list_cols:
                                    if col in value:
                                        merged_cols[col] = deepcopy(value[col])
                                    else:
                                        merged_cols[col] = [
                                            deepcopy(orig_list_cols[col][orig_index_by_key[k]])
                                            if k in orig_index_by_key else ""
                                            for k in target_keys
                                        ]
                                for col in value:
                                    if col not in merged_cols:
                                        merged_cols[col] = deepcopy(value[col])
                                for idx in missing_orig_indices:
                                    for col in orig_list_cols:
                                        merged_cols[col].append(deepcopy(orig_list_cols[col][idx]))
                                    for col in value:
                                        if col not in orig_list_cols:
                                            merged_cols[col].append("")
                                params[table] = merged_cols
                                if dropped_cols:
                                    restored_col_tables.append(table)
                                if missing_orig_indices:
                                    restored_row_tables.append(table)
                            continue
                        elif dropped_cols or target_len < orig_len:
                            params.pop(table, None)
                            malformed.append(table)
                            continue
                        elif reordered_cols:
                            merged_cols = {col: deepcopy(value[col]) for col in orig_list_cols}
                            for col in value:
                                if col not in merged_cols:
                                    merged_cols[col] = deepcopy(value[col])
                            params[table] = merged_cols
                            continue
                    elif dropped_cols:
                        params.pop(table, None)
                        malformed.append(table)
                        continue
            else:
                index_keys = [
                    col for col in value if str(col).split(".")[0].lower() in INDEX_HEADER_NAMES
                ]
                if index_keys and list(value.keys())[:len(index_keys)] != index_keys:
                    data_keys = [col for col in value if col not in index_keys]
                    params[table] = {col: value[col] for col in [*index_keys, *data_keys]}
        if malformed:
            notes.append("AI guard: ignored malformed table update(s) for " + ", ".join(malformed) + ".")
        if unrecognized_tables:
            notes.append(
                "AI guard: ignored unrecognized parameter table(s) "
                + ", ".join(unrecognized_tables)
                + "."
            )
        if restored_col_tables:
            notes.append(
                "AI guard: restored omitted column(s) from original values in "
                + ", ".join(restored_col_tables)
                + "."
            )
        if restored_row_tables:
            notes.append(
                "AI guard: preserved omitted row(s) from original values in "
                + ", ".join(restored_row_tables)
                + "."
            )
        added = sorted(table for table in params if table not in original_params)
        if added:
            notes.append("AI guard: the response added new table(s) " + ", ".join(added)
                         + "; review them before saving.")
        if not params:
            cleaned.pop("df_parameters", None)

    if "df_sets" in cleaned:
        original_sets = original.get("df_sets") or {}
        sets = cleaned["df_sets"]
        if not isinstance(sets, dict):
            cleaned.pop("df_sets", None)
            notes.append("AI guard: ignored malformed df_sets section.")
        else:
            allowed_set_names = (
                set(original_sets) | set(NODE_SETS) | set(OPTION_SETS) | {"TimePeriods"}
            ) - {"Units", "Overview", "Schematic", "proprietary_data"}
            malformed_set_keys = []
            restored_sets = []
            for set_name in list(sets.keys()):
                value = sets[set_name]
                if (
                    not isinstance(set_name, str)
                    or set_name not in allowed_set_names
                    or set_name.lower() in ("units", "overview", "schematic", "proprietary_data")
                    or not isinstance(value, list)
                    or any(not isinstance(item, str) or not item.strip() for item in value)
                ):
                    sets.pop(set_name, None)
                    malformed_set_keys.append(set_name)
                    continue
                stripped = [item.strip() for item in value]
                if len(set(stripped)) != len(stripped):
                    sets.pop(set_name, None)
                    malformed_set_keys.append(set_name)
                    continue
                orig_raw = original_sets.get(set_name)
                orig_clean = (
                    [item.strip() for item in orig_raw if isinstance(item, str) and item.strip()]
                    if isinstance(orig_raw, list)
                    else []
                )
                if orig_clean and not stripped:
                    sets.pop(set_name, None)
                    malformed_set_keys.append(set_name)
                    continue
                orig_seen = set(orig_clean)
                stripped_seen = set(stripped)
                missing_orig = [item for item in orig_clean if item not in stripped_seen]
                if missing_orig:
                    sets[set_name] = [*orig_clean, *(item for item in stripped if item not in orig_seen)]
                    restored_sets.append(set_name)
                else:
                    sets[set_name] = stripped
            if malformed_set_keys:
                notes.append(
                    "AI guard: ignored malformed set entries for "
                    + ", ".join(sorted(str(k) for k in malformed_set_keys))
                    + "."
                )
            if restored_sets:
                notes.append(
                    "AI guard: preserved omitted set entry/entries from original values in "
                    + ", ".join(sorted(restored_sets))
                    + "."
                )
            added_sets = sorted(set_name for set_name in sets if set_name not in original_sets)
            if added_sets:
                notes.append("AI guard: the response added new set entries " + ", ".join(added_sets)
                             + "; review them before saving.")
            if not sets:
                cleaned.pop("df_sets", None)

    allowed_keys = {"df_sets", "df_parameters"}
    removed = sorted(key for key in cleaned if key not in allowed_keys)
    for key in removed:
        cleaned.pop(key, None)
    if removed:
        notes.append(
            "AI guard: ignored non-editable or unrecognized top-level field(s) "
            + ", ".join(removed)
            + "."
        )
    if had_any_keys and not cleaned and notes:
        return None, notes
    return cleaned, notes


def clean_ai_questions(raw_questions):
    if isinstance(raw_questions, list) and all(isinstance(q, str) for q in raw_questions):
        cleaned = [q.strip() for q in raw_questions if q.strip()]
        return cleaned or None
    return None


def _reject_nonfinite(constant):
    raise ValueError(f"Invalid non-finite JSON constant: {constant}")


def parse_ai_json_response(response_text):
    if isinstance(response_text, dict):
        return deepcopy(response_text)
    if not isinstance(response_text, str) or not response_text.strip():
        raise ValueError("Empty AI response.")

    text = response_text.strip()
    parsed = None
    try:
        parsed = json.loads(text, parse_constant=_reject_nonfinite)
    except json.JSONDecodeError:
        fenced = re.search(r"```(?:json)?\s*([\s\S]*?)```", text, re.IGNORECASE)
        if fenced:
            try:
                parsed = json.loads(fenced.group(1).strip(), parse_constant=_reject_nonfinite)
            except json.JSONDecodeError:
                parsed = None
        if parsed is None:
            start = text.find("{")
            end = text.rfind("}")
            if 0 <= start < end:
                parsed = json.loads(text[start:end + 1], parse_constant=_reject_nonfinite)
            else:
                raise

    if not isinstance(parsed, dict):
        raise ValueError("AI response must be a JSON object.")
    return parsed


def generate_data_update(
    scenario,
    user_prompt,
    ai_client,
    validation_findings=None,
    conversation_history=None,
    staged_updates=None,
):
    data_input = scenario.get("data_input", None)
    if not data_input:
        return {"status": "error", "errorMessage": "unable to process request"}

    working_input = deepcopy(data_input)
    if isinstance(staged_updates, dict) and staged_updates:
        cleaned_staged, _ = sanitize_ai_updated_scenario(data_input, staged_updates)
        if cleaned_staged:
            if isinstance(cleaned_staged.get("df_sets"), dict):
                working_input.setdefault("df_sets", {}).update(cleaned_staged["df_sets"])
            if isinstance(cleaned_staged.get("df_parameters"), dict):
                working_input.setdefault("df_parameters", {}).update(cleaned_staged["df_parameters"])

    prompt = FormatPrompt(
        user_prompt=user_prompt,
        data=working_input,
        optimization_settings=scenario.get("optimization"),
        validation_findings=validation_findings,
        conversation_history=conversation_history,
    )
    _log.info("hitting cborg now")
    try:
        resp = ai_client.prompt(prompt, add_to_history=False, messages=[])
        _log.debug("AI raw response length: %d", len(resp) if isinstance(resp, str) else 0)
        answer = parse_ai_json_response(resp)
    except RuntimeError as err:
        return {"status": "error", "errorMessage": str(err) or "AI request failed."}
    except Exception as err:
        _log.error(f"unable to parse AI response: {err}")
        return {
            "status": "error",
            "errorMessage": "Unable to parse AI response as valid JSON. Please try rephrasing your request.",
        }

    status = answer.get("status")
    _log.info(f"ai response status: {status}")
    clean_questions = clean_ai_questions(answer.get("questions"))
    if status is not None and status != "success":
        err_msg = answer.get("errorMessage") or answer.get("detail") or answer.get("error")
        if not isinstance(err_msg, str) or not err_msg.strip():
            err_msg = "The AI assistant could not fulfill this request."
        else:
            err_msg = err_msg.strip()
        _log.info(f"error response from AI: {err_msg}")
        error_payload = {"status": "error", "errorMessage": err_msg}
        if clean_questions:
            error_payload["questions"] = clean_questions
        return error_payload

    normalized = {"status": "success"}
    reply = answer.get("reply")
    if isinstance(reply, str) and reply.strip():
        normalized["reply"] = reply.strip()
    elif reply is not None:
        _log.info(f"dropping empty or malformed AI reply: {reply!r}")

    notes = answer.get("updateNotes") if "updateNotes" in answer else answer.get("updatedNotes")
    clean_notes = None
    if isinstance(notes, str):
        stripped = notes.strip()
        if stripped:
            clean_notes = [stripped]
    elif isinstance(notes, list):
        if all(isinstance(n, str) for n in notes):
            stripped_list = [n.strip() for n in notes if n.strip()]
            if stripped_list:
                clean_notes = stripped_list
        else:
            _log.info(f"dropping malformed AI updateNotes: {notes!r}")
    elif notes is not None:
        _log.info(f"dropping malformed AI updateNotes: {notes!r}")

    if clean_questions:
        normalized["questions"] = clean_questions
    elif answer.get("questions") is not None and not isinstance(answer.get("questions"), list):
        _log.info(f"dropping malformed AI questions: {answer.get('questions')!r}")

    guard_notes = []
    updated_scenario = answer.get("updatedScenario")
    if updated_scenario is not None:
        cleaned_scenario, guard_notes = sanitize_ai_updated_scenario(working_input, updated_scenario)
        if cleaned_scenario is None:
            _log.info(f"AI response failed the structural guard: {guard_notes[0]}")
            error_response = {"status": "error", "errorMessage": guard_notes[0]}
            if clean_questions:
                error_response["questions"] = clean_questions
            return error_response
        if cleaned_scenario:
            normalized["updatedScenario"] = cleaned_scenario

    all_notes = (clean_notes or []) + guard_notes
    if all_notes:
        normalized["updateNotes"] = all_notes

    has_content = bool(
        normalized.get("updatedScenario")
        or normalized.get("questions")
        or normalized.get("reply")
        or clean_notes
    )
    if not has_content:
        err_msg = guard_notes[0] if guard_notes else "The AI response did not include a reply or scenario changes."
        return {"status": "error", "errorMessage": err_msg}
    return normalized


def generate_optimization_diagnosis(scenario, error_message, ai_client):
    results = scenario.get("results") or {}
    orig_meta = {
        "input_revision": scenario.get("input_revision") or input_revision(scenario),
        "run_id": results.get("run_id"),
        "status": results.get("status"),
    }
    failure_message = results.get("error") or error_message
    if not failure_message and (
        results.get("status") == "Infeasible" or results.get("terminationCondition") == "infeasible"
    ):
        failure_message = "Optimization terminated as infeasible."
    if not failure_message:
        return None, {
            "status": "error",
            "errorMessage": "No optimization failure message was available to diagnose.",
        }, orig_meta

    diagnosis_context = build_diagnosis_context(scenario)
    truncated_failure_message = summarize_long_text(failure_message, start_chars=6000, end_chars=4000)
    prompt = FormatOptimizationDiagnosisPrompt(
        error_message=truncated_failure_message,
        diagnosis_context=json.dumps(diagnosis_context, default=str),
        optimization_settings=scenario.get("optimization"),
    )
    _log.info("hitting cborg for optimization diagnosis")

    try:
        resp = ai_client.prompt(prompt, add_to_history=False, messages=[])
        answer = parse_ai_json_response(resp)
    except Exception as e:
        _log.error(f"unable to parse diagnosis response: {e}")
        return None, {
            "status": "error",
            "errorMessage": f"Unable to process AI diagnosis response: {e}",
        }, orig_meta

    if not isinstance(answer, dict):
        return None, {"status": "error", "errorMessage": "AI returned an invalid diagnosis."}, orig_meta
    if answer.get("status") != "success":
        raw_err = answer.get("errorMessage")
        err_msg = raw_err.strip() if isinstance(raw_err, str) and raw_err.strip() else "AI could not diagnose the optimization failure."
        return None, {
            "status": "error",
            "errorMessage": err_msg,
        }, orig_meta

    if (
        not isinstance(answer.get("summary"), str)
        or not isinstance(answer.get("likelyCauses", []), list)
        or not all(isinstance(item, str) for item in answer.get("likelyCauses", []))
        or not isinstance(answer.get("cautionNotes", []), list)
        or not all(isinstance(item, str) for item in answer.get("cautionNotes", []))
        or not isinstance(answer.get("nextSteps"), list)
        or not all(
            isinstance(step, dict)
            and isinstance(step.get("title"), str)
            and isinstance(step.get("instruction"), str)
            and all(step.get(key) is None or isinstance(step[key], str) for key in ("reason", "appArea"))
            for step in answer.get("nextSteps", [])
        )
    ):
        return None, {
            "status": "error",
            "errorMessage": "AI returned an invalid diagnosis format. Please try again.",
        }, orig_meta

    clean_steps = [
        {
            "title": step["title"],
            "instruction": step["instruction"],
            **({"reason": step["reason"]} if step.get("reason") is not None else {}),
            **({"appArea": step["appArea"]} if step.get("appArea") is not None else {}),
        }
        for step in answer.get("nextSteps", [])
    ]

    diagnosis_record = {
        "status": "success",
        "summary": answer.get("summary", ""),
        "likelyCauses": answer.get("likelyCauses", []),
        "nextSteps": clean_steps,
        "cautionNotes": [*answer.get("cautionNotes", []), DIAGNOSTIC_LIMITATION],
        "diagnosedAt": utc_timestamp(),
        "sourceErrorMessage": failure_message,
        "outdated": False,
    }
    return diagnosis_record, None, orig_meta


def mark_diagnosis_staleness(diagnosis_record, updated_target, orig_meta):
    orig_rev = orig_meta.get("input_revision")
    orig_run_id = orig_meta.get("run_id")
    orig_status = orig_meta.get("status")
    target_rev = updated_target.get("input_revision") or input_revision(updated_target)
    target_results = updated_target.get("results") or {}
    target_run_id = target_results.get("run_id")
    target_status = target_results.get("status")
    if orig_rev and target_rev and target_rev != orig_rev:
        diagnosis_record["outdated"] = True
        diagnosis_record["outdatedAt"] = utc_timestamp()
        diagnosis_record["outdatedReason"] = "inputs_updated"
    elif (
        target_run_id != orig_run_id
        or (
            target_status != orig_status
            and target_status in ("Optimized", "Preparing inputs", "Building model", "Solving model", "Generating output", "Running", "Queued")
        )
    ):
        diagnosis_record["outdated"] = True
        diagnosis_record["outdatedAt"] = utc_timestamp()
        diagnosis_record["outdatedReason"] = "optimization_restarted"
