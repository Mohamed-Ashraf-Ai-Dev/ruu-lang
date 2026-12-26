# Tools defined by their argument type

`import agent_tool;` builds the description a model needs out of the handler's own argument struct,
so nothing is written beside the handler that could drift from it.

```ruu
import agent_tool;

struct WeatherArgs {
  city: string,
  days: int64,
  celsius: bool,
  note: ?string,
}

fn weather(a: WeatherArgs) -> string { return a.city + " for " + to_string(a.days) + " days"; }

fn main() {
  let description = agent_tool::tool("weather", "Forecast for a city",
    WeatherArgs { city: "", days: 0, celsius: true, note: none });
  print(description);
}
```

gives

```json
{"name":"weather","description":"Forecast for a city","parameters":{"type":"object",
 "properties":{"city":{"type":"string"},"days":{"type":"integer"},"celsius":{"type":"boolean"},
 "note":{"type":"string"}},"required":["city","days","celsius"]}}
```

- The field names and their declared types come from `reflect::field_names` and
  `reflect::field_types`, decided by the compiler from the struct, not written here.
- The handler takes that same struct, so the checker keeps the schema and the handler the same
  thing: change a field's type and the schema changes; change the handler's parameter and the
  program stops compiling. There is no annotation to keep in sync because there is no annotation.
- The type map: `string`->string, `bool`->boolean, `int*`/`uint*`->integer,
  `float32`/`float64`/`decimal`/`money`->number, `Vec<..>`/`[..]`->array, anything else->object.
- An optional field (`?string`) is reported by its inner type and left out of `required`.
- `agent_tool::parameters(args)` alone gives just the JSON Schema object, and
  `agent_tool::json_type("?int64")` gives one field's JSON type.

**The limit, and it is the first thing a caller will hit:** the parameter struct must be FLAT. A
nested struct reports its own name, not its fields, so its shape cannot be described yet - it comes
out as `{"type":"object"}` with no properties. A recursive descriptor is a separate, bigger
builtin; this library does not pretend to have it.
