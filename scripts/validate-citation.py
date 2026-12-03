"""Optional developer CFF proof using an explicitly supplied official schema.

No network access. Requires the developer's existing Python jsonschema package;
neither Python nor this validator is a runtime/MCP dependency.
"""

import argparse
import hashlib
import json
from pathlib import Path

import jsonschema

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("schema", type=Path, help="Downloaded official CFF 1.2.0 schema")
parser.add_argument("--citation", type=Path, default=Path(__file__).resolve().parents[1] / "CITATION.cff")
args = parser.parse_args()
schema_bytes = args.schema.read_bytes()
if hashlib.sha256(schema_bytes).hexdigest() != "0b8d22140da702d766df318dcff3a91af2f39521298dcf36d76315fd99cc169b":
    parser.error("Schema differs from the reviewed official CFF 1.2.0 schema")
schema = json.loads(schema_bytes)
jsonschema.Draft7Validator.check_schema(schema)
jsonschema.Draft7Validator(schema, format_checker=jsonschema.FormatChecker()).validate(
    json.loads(args.citation.read_text(encoding="utf-8"))
)
print("Citation validates against the reviewed official CFF 1.2.0 schema")
