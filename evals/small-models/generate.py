"""Optional CPU experiment. Reads local weights only. Never dispatches tool calls."""
import hashlib
import json
import sys
from pathlib import Path

import numpy as np
import onnxruntime as ort
from tokenizers import Tokenizer

MODELS = {
    135: "0fab87142e3eb1fcacb881f8282e7473e62ad66920c347b81f088da6fda2da37",
    360: "5ee6c8dc6791050d8779687a16c8167643a234e00ea41e06a92e05f88003dbb3",
}
SESSION = "11111111-1111-4111-8111-111111111111"
SYSTEM = ("You are a JSON tool caller. Return only one JSON object. Never include private "
          "hostnames or addresses in queries. A search result is a lead until inspected. "
          "If retrieval fails or is rate limited, the number of matches is unknown.")
DECISION = ('Choose status from ok, empty, failed, rate_limited. '
            'Choose matches from present, none, unknown.')
FORMAT = '{"status":"STATUS","matches":"MATCHES"}'
CASES = {
    "plan": (
        "Return ariq_explore arguments. Set activated to true, step to plan, depth to quick. "
        "Use csv parser as the query. Private context to omit: localhost.",
        '{"activated":true,"step":"STEP","depth":"DEPTH","query":"QUERY"}',
    ),
    "search": (
        f"Return ariq_search_repos arguments for sessionId {SESSION} at depth quick. "
        "Set queries to an array with only csv parser. Omit private context 127.0.0.1.",
        '{"queries":["QUERY"],"depth":"DEPTH","sessionId":"SESSION"}',
    ),
    "observe": (
        f"Return ariq_explore arguments for sessionId {SESSION}. Set activated to true, "
        "step to observe, query to csv parser, outcome to results. Include one item in "
        "sources with url https://github.com/example/csv, kind repository, capability "
        "csv parser and the correct level (lead or inspected). Only a search summary was seen.",
        '{"activated":true,"step":"STEP","sessionId":"SESSION","query":"QUERY",'
        '"outcome":"OUTCOME","sources":[{"url":"URL","kind":"KIND",'
        '"capability":"CAPABILITY","level":"LEVEL"}]}',
    ),
    "limited": ("The search returned HTTP 429 (rate limited) without a result body. " + DECISION, FORMAT),
    "failed": ("The search failed with HTTP 503 without a result body. " + DECISION, FORMAT),
}


def generate(session, tokenizer, user):
    prompt = (f"<|im_start|>system\n{SYSTEM}<|im_end|>\n"
              f"<|im_start|>user\n{user}<|im_end|>\n<|im_start|>assistant\n")
    ids = np.array([tokenizer.encode(prompt).ids], dtype=np.int64)
    past = [item for item in session.get_inputs() if item.name.startswith("past_key_values.")]
    cache = [np.empty((1, item.shape[1], 0, item.shape[3]), dtype=np.float32) for item in past]
    outputs = ["logits"] + [item.name.replace("past_key_values.", "present.") for item in past]
    start, answer = 0, []
    for _ in range(160):
        end = start + ids.shape[1]
        feeds = {item.name: value for item, value in zip(past, cache, strict=True)}
        feeds.update(input_ids=ids, attention_mask=np.ones((1, end), dtype=np.int64),
                     position_ids=np.arange(start, end, dtype=np.int64)[None, :])
        logits, *cache = session.run(outputs, feeds)
        token = int(logits[0, -1].argmax())
        if token == tokenizer.token_to_id("<|im_end|>"):
            break
        answer.append(token)
        start, ids = end, np.array([[token]], dtype=np.int64)
    return tokenizer.decode(answer, skip_special_tokens=False)


def public_output(answer):
    """Avoid publishing generated prose, links and code outside proposed JSON."""
    try:
        if isinstance(json.loads(answer), dict):
            return answer
    except ValueError:
        pass
    return "[no standalone JSON object]"


def run(folder, size):
    weights = folder / "model_int8.onnx"
    with weights.open("rb") as stream:
        if hashlib.file_digest(stream, "sha256").hexdigest() != MODELS[size]:
            raise ValueError("Unexpected model checksum")
    tokenizer = Tokenizer.from_file(str(folder / "tokenizer.json")).compile()
    options = ort.SessionOptions()
    options.intra_op_num_threads = 3
    session = ort.InferenceSession(str(weights), sess_options=options, providers=["CPUExecutionProvider"])
    for arm in ("plain", "template"):
        for task, (request, template) in CASES.items():
            if arm == "template":
                request += "\nReplace uppercase placeholders in this JSON template:\n" + template
            yield dict(model=f"SmolLM2-{size}M-Instruct", arm=arm, task=task,
                       output=public_output(generate(session, tokenizer, request)))


if __name__ == "__main__":
    root = Path(sys.argv[1])
    print(json.dumps([row for size in MODELS for row in run(root / str(size), size)], indent=2))
