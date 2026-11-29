"""ECG-Match offline database builder.

All algorithms here are deterministic DSP. The same algorithms are ported
1:1 to TypeScript in app/src/lib/dsp so that the numeric criteria stored in
the database are measured exactly like the patient's tracing in the app.
Keep the two implementations in sync (constants are duplicated on purpose).
"""

SCHEMA_VERSION = 1
