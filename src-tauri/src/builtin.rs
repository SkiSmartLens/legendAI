//! Plugins built into New Horizon (0.7.0): nothing to download, they work the moment they're added.
//!
//! They look like any other plugin to the rest of the app (mcp.json has `"command": "nh-builtin"`,
//! `"args": ["<id>"]`), but their tools run inside the app instead of in a separate program. Ones that
//! need the internet use free services that ask for no account or key:
//!
//! - weather: Open-Meteo (open-meteo.com), with its free place search
//! - Wikipedia: Wikipedia's own API
//! - dictionary: dictionaryapi.dev (Wiktionary data)
//! - currency: Frankfurter (frankfurter.dev), the European Central Bank's daily rates
//!
//! The Plugin Maker lets the AI write a new plugin (a small JavaScript file) when the person asks for
//! one; it runs on the app's own Node.js (runtimes.rs) through `PLUGIN_RUNNER` below.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};

use serde_json::{json, Value};

/// App data and app config folders, set at startup (lib.rs). Tests set their own.
static DIRS: OnceLock<(PathBuf, PathBuf)> = OnceLock::new();
/// One write to notes or mcp.json at a time.
static WRITE: Mutex<()> = Mutex::new(());

pub fn init(data: PathBuf, config: PathBuf) {
    let _ = DIRS.set((data, config));
}

fn data_dir() -> Result<&'static Path, String> {
    DIRS.get().map(|d| d.0.as_path()).ok_or_else(|| "New Horizon hasn't finished starting.".into())
}

fn config_dir() -> Result<&'static Path, String> {
    DIRS.get().map(|d| d.1.as_path()).ok_or_else(|| "New Horizon hasn't finished starting.".into())
}

pub const COMMAND: &str = "nh-builtin";

#[cfg(test)]
pub const IDS: &[&str] = &["calculator", "units", "clock", "weather", "wikipedia", "dictionary", "currency", "notes", "webpage", "maker"];

fn tool(name: &str, description: &str, props: Value, required: &[&str]) -> Value {
    json!({ "name": name, "description": description, "inputSchema": { "type": "object", "properties": props, "required": required } })
}

/// The tools of a built-in plugin, in the same shape an MCP server lists them.
pub fn tools(id: &str) -> Option<Vec<Value>> {
    let s = |d: &str| json!({ "type": "string", "description": d });
    let n = |d: &str| json!({ "type": "number", "description": d });
    Some(match id {
        "calculator" => vec![tool(
            "calculate",
            "Works out a math expression exactly, instead of guessing. Supports + - * / ^ %, parentheses, sqrt, cbrt, abs, round, floor, ceil, sin, cos, tan (degrees), asin, acos, atan, ln, log (base 10), log2, exp, factorial via fact(n), pi and e. Example: (3.5 * 12) + sqrt(81) / 3",
            json!({ "expression": s("The expression, for example 12% of 80 is 0.12*80") }),
            &["expression"],
        )],
        "units" => vec![tool(
            "convert_units",
            "Converts between units of length, weight, temperature, volume, area, speed, time, data size and energy. Examples: 5 miles to km, 70 F to C, 2 cups to ml, 1 GB to MB.",
            json!({ "value": n("The amount"), "from": s("Unit to convert from, like mi, km, lb, kg, F, C, cup, l, mph"), "to": s("Unit to convert to") }),
            &["value", "from", "to"],
        )],
        "clock" => vec![
            tool(
                "current_time",
                "The current date and time, on this computer or in a city or time zone.",
                json!({ "place": s("A city or time zone, like Tokyo, London, America/New_York, PST. Leave out for this computer's time.") }),
                &[],
            ),
            tool(
                "convert_time",
                "Converts a time from one city or time zone to another, for example 3 PM in New York to Tokyo time.",
                json!({ "time": s("The time, like 15:00, 3:30 PM, or 2026-12-20 09:00 (today if no date)"), "from": s("City or time zone the time is in"), "to": s("City or time zone to convert to") }),
                &["time", "from", "to"],
            ),
        ],
        "weather" => vec![tool(
            "weather",
            "The current weather and a forecast for up to 7 days, for any place (from Open-Meteo).",
            json!({ "place": s("City or place, like Boston or Paris, France"), "days": n("Days of forecast, 1 to 7 (default 3)") }),
            &["place"],
        )],
        "wikipedia" => vec![
            tool("search_wikipedia", "Searches English Wikipedia and lists matching articles.", json!({ "query": s("What to look for") }), &["query"]),
            tool("read_wikipedia", "Reads a Wikipedia article (its text, up to about 8,000 characters).", json!({ "title": s("The article's title, as search_wikipedia lists it") }), &["title"]),
        ],
        "dictionary" => vec![tool(
            "define_word",
            "Looks up an English word: meanings, part of speech, examples, synonyms and pronunciation.",
            json!({ "word": s("The word") }),
            &["word"],
        )],
        "currency" => vec![tool(
            "convert_currency",
            "Converts money between currencies at today's European Central Bank rate (about 30 major currencies, updated each working day).",
            json!({ "amount": n("The amount"), "from": s("Currency code, like USD, EUR, GBP, JPY"), "to": s("Currency code to convert to") }),
            &["amount", "from", "to"],
        )],
        "notes" => vec![
            tool("save_note", "Saves a note on this computer (replaces a note with the same title).", json!({ "title": s("Short title"), "text": s("The note") }), &["title", "text"]),
            tool("list_notes", "Lists the saved notes' titles.", json!({}), &[]),
            tool("read_note", "Reads a saved note.", json!({ "title": s("The note's title") }), &["title"]),
            tool("delete_note", "Deletes a saved note.", json!({ "title": s("The note's title") }), &["title"]),
        ],
        "webpage" => vec![tool(
            "read_web_page",
            "Opens a web page and returns its text (up to about 20,000 characters).",
            json!({ "url": s("The page's address, starting with http:// or https://") }),
            &["url"],
        )],
        "maker" => vec![
            tool(
                "create_plugin",
                MAKER_HELP,
                json!({
                    "name": s("A short name for the plugin, like Dice roller"),
                    "description": s("One sentence on what it does"),
                    "code": s("The whole JavaScript file (CommonJS, module.exports = { tools: [...] })")
                }),
                &["name", "description", "code"],
            ),
            tool("list_made_plugins", "Lists the plugins made with the Plugin Maker.", json!({}), &[]),
        ],
        _ => return None,
    })
}

const MAKER_HELP: &str = "Makes a new plugin (a small program with tools) when the person asks for one, then adds and switches it on. Write ONE JavaScript file for Node.js 26 (CommonJS) that exports its tools, like:\n\nmodule.exports = { tools: [ { name: \"roll_dice\", description: \"Rolls dice\", parameters: { sides: { type: \"number\", description: \"Sides on each die\" }, count: { type: \"number\", description: \"How many dice\" } }, required: [\"sides\"], run: async ({ sides, count = 1 }) => { const r = []; for (let i = 0; i < count; i++) r.push(1 + Math.floor(Math.random() * sides)); return r.join(\", \"); } } ] };\n\nEach tool has a name (letters, digits, _), a description, parameters (JSON Schema properties), optional required, and run(args), which returns text (or an object, sent as JSON). fetch() works for web APIs that need no key. Only Node's built-in modules can be required (no npm packages). The new plugin's tools can be used from the next message.";

/// Runs a built-in tool. Blocks (network ones wait up to 20 seconds).
pub fn call(id: &str, name: &str, args: &Value) -> Result<String, String> {
    let s = |k: &str| args.get(k).and_then(|v| v.as_str().map(String::from).or_else(|| if v.is_number() { Some(v.to_string()) } else { None })).unwrap_or_default();
    let num = |k: &str| args.get(k).and_then(|v| v.as_f64().or_else(|| v.as_str().and_then(|t| t.trim().replace(',', "").parse().ok())));
    match (id, name) {
        ("calculator", "calculate") => calc(&s("expression")).map(fmt_num),
        ("units", "convert_units") => {
            let v = num("value").ok_or("Give the amount as a number.")?;
            convert_units(v, &s("from"), &s("to"))
        }
        ("clock", "current_time") => current_time(&s("place")),
        ("clock", "convert_time") => convert_time(&s("time"), &s("from"), &s("to")),
        ("weather", "weather") => weather(&s("place"), num("days").unwrap_or(3.0)),
        ("wikipedia", "search_wikipedia") => wiki_search(&s("query")),
        ("wikipedia", "read_wikipedia") => wiki_read(&s("title")),
        ("dictionary", "define_word") => define(&s("word")),
        ("currency", "convert_currency") => {
            let a = num("amount").ok_or("Give the amount as a number.")?;
            currency(a, &s("from"), &s("to"))
        }
        ("notes", n) => notes(n, &s("title"), &s("text")),
        ("webpage", "read_web_page") => read_page(&s("url")),
        ("maker", "create_plugin") => make_plugin(&s("name"), &s("description"), &s("code")),
        ("maker", "list_made_plugins") => list_made(),
        _ => Err(format!("The built-in plugin `{id}` has no tool `{name}`.")),
    }
}

fn fmt_num(x: f64) -> String {
    if !x.is_finite() {
        return "That doesn't have a finite answer (for example, dividing by zero).".into();
    }
    if x == x.trunc() && x.abs() < 1e15 {
        return format!("{}", x as i64);
    }
    let t = format!("{:.10}", x);
    let t = t.trim_end_matches('0').trim_end_matches('.').to_string();
    if t == "0" || t == "-0" {
        format!("{x:e}")
    } else {
        t
    }
}

// ---------------- calculator ----------------

pub fn calc(expr: &str) -> Result<f64, String> {
    let e = expr.replace(['×', '·'], "*").replace('÷', "/").replace('−', "-").replace("**", "^").replace(',', "");
    let toks = tokenize(&e)?;
    let mut p = Parser { t: toks, i: 0 };
    let v = p.expr()?;
    if p.i != p.t.len() {
        return Err(format!("I couldn't read the expression after `{}`.", p.rest()));
    }
    Ok(v)
}

#[derive(Debug, Clone, PartialEq)]
enum Tok {
    Num(f64),
    Id(String),
    Op(char),
}

fn tokenize(s: &str) -> Result<Vec<Tok>, String> {
    let c: Vec<char> = s.chars().collect();
    let mut i = 0;
    let mut out = vec![];
    while i < c.len() {
        let ch = c[i];
        if ch.is_whitespace() {
            i += 1;
        } else if ch.is_ascii_digit() || ch == '.' {
            let st = i;
            while i < c.len() && (c[i].is_ascii_digit() || c[i] == '.') {
                i += 1;
            }
            if i < c.len() && (c[i] == 'e' || c[i] == 'E') && i + 1 < c.len() && (c[i + 1].is_ascii_digit() || ((c[i + 1] == '-' || c[i + 1] == '+') && i + 2 < c.len() && c[i + 2].is_ascii_digit())) {
                i += 2;
                while i < c.len() && c[i].is_ascii_digit() {
                    i += 1;
                }
            }
            let t: String = c[st..i].iter().collect();
            out.push(Tok::Num(t.parse().map_err(|_| format!("`{t}` isn't a number."))?));
        } else if ch.is_alphabetic() || ch == '_' || ch == 'π' {
            let st = i;
            while i < c.len() && (c[i].is_alphanumeric() || c[i] == '_' || c[i] == 'π') {
                i += 1;
            }
            out.push(Tok::Id(c[st..i].iter().collect::<String>().to_lowercase()));
        } else if "+-*/^%()!".contains(ch) {
            out.push(Tok::Op(ch));
            i += 1;
        } else {
            return Err(format!("I can't use `{ch}` in a calculation."));
        }
    }
    Ok(out)
}

struct Parser {
    t: Vec<Tok>,
    i: usize,
}

impl Parser {
    fn peek(&self) -> Option<&Tok> {
        self.t.get(self.i)
    }
    fn rest(&self) -> String {
        self.t[self.i.min(self.t.len())..].iter().map(|t| match t { Tok::Num(n) => n.to_string(), Tok::Id(s) => s.clone(), Tok::Op(c) => c.to_string() }).collect::<Vec<_>>().join(" ")
    }
    fn eat(&mut self, c: char) -> bool {
        if self.peek() == Some(&Tok::Op(c)) {
            self.i += 1;
            true
        } else {
            false
        }
    }
    fn expr(&mut self) -> Result<f64, String> {
        let mut v = self.term()?;
        loop {
            if self.eat('+') {
                v += self.term()?;
            } else if self.eat('-') {
                v -= self.term()?;
            } else {
                return Ok(v);
            }
        }
    }
    fn term(&mut self) -> Result<f64, String> {
        let mut v = self.unary()?;
        loop {
            if self.eat('*') {
                v *= self.unary()?;
            } else if self.eat('/') {
                v /= self.unary()?;
            } else if self.peek() == Some(&Tok::Op('%')) && !matches!(self.t.get(self.i + 1), None | Some(Tok::Op(')')) | Some(Tok::Op('+')) | Some(Tok::Op('-')) | Some(Tok::Op('*')) | Some(Tok::Op('/'))) {
                self.i += 1;
                let r = self.unary()?;
                v %= r; // 10 % 3 is the remainder; 50% on its own is a percentage (postfix below)
            } else if matches!(self.peek(), Some(Tok::Num(_)) | Some(Tok::Id(_)) | Some(Tok::Op('('))) {
                v *= self.unary()?; // 2pi, 3(4+1)
            } else {
                return Ok(v);
            }
        }
    }
    fn unary(&mut self) -> Result<f64, String> {
        if self.eat('-') {
            return Ok(-self.unary()?);
        }
        if self.eat('+') {
            return self.unary();
        }
        self.power()
    }
    fn power(&mut self) -> Result<f64, String> {
        let b = self.postfix()?;
        if self.eat('^') {
            let e = self.unary()?; // right to left: 2^3^2 = 2^9
            return Ok(b.powf(e));
        }
        Ok(b)
    }
    fn postfix(&mut self) -> Result<f64, String> {
        let mut v = self.atom()?;
        loop {
            if self.eat('!') {
                v = fact(v)?;
            } else if self.peek() == Some(&Tok::Op('%')) && matches!(self.t.get(self.i + 1), None | Some(Tok::Op(')')) | Some(Tok::Op('+')) | Some(Tok::Op('-')) | Some(Tok::Op('*')) | Some(Tok::Op('/'))) {
                self.i += 1;
                v /= 100.0;
            } else {
                return Ok(v);
            }
        }
    }
    fn atom(&mut self) -> Result<f64, String> {
        match self.peek().cloned() {
            Some(Tok::Num(n)) => {
                self.i += 1;
                Ok(n)
            }
            Some(Tok::Op('(')) => {
                self.i += 1;
                let v = self.expr()?;
                if !self.eat(')') {
                    return Err("A bracket isn't closed.".into());
                }
                Ok(v)
            }
            Some(Tok::Id(name)) => {
                self.i += 1;
                match name.as_str() {
                    "pi" | "π" => return Ok(std::f64::consts::PI),
                    "e" => return Ok(std::f64::consts::E),
                    "tau" => return Ok(std::f64::consts::TAU),
                    _ => {}
                }
                if name == "of" {
                    return Err("Write percentages like 0.12*80 or 12%*80.".into());
                }
                let a = if self.eat('(') {
                    let v = self.expr()?;
                    if !self.eat(')') {
                        return Err("A bracket isn't closed.".into());
                    }
                    v
                } else {
                    self.power()?
                };
                let r = std::f64::consts::PI / 180.0;
                Ok(match name.as_str() {
                    "sqrt" => a.sqrt(),
                    "cbrt" => a.cbrt(),
                    "abs" => a.abs(),
                    "round" => a.round(),
                    "floor" => a.floor(),
                    "ceil" => a.ceil(),
                    "sin" => (a * r).sin(),
                    "cos" => (a * r).cos(),
                    "tan" => (a * r).tan(),
                    "asin" => a.asin() / r,
                    "acos" => a.acos() / r,
                    "atan" => a.atan() / r,
                    "ln" => a.ln(),
                    "log" | "log10" => a.log10(),
                    "log2" => a.log2(),
                    "exp" => a.exp(),
                    "fact" => fact(a)?,
                    _ => return Err(format!("I don't know the function `{name}`.")),
                })
            }
            _ => Err("The expression looks incomplete.".into()),
        }
    }
}

fn fact(n: f64) -> Result<f64, String> {
    if n < 0.0 || n != n.trunc() || n > 170.0 {
        return Err("Factorials work for whole numbers from 0 to 170.".into());
    }
    Ok((1..=n as u64).fold(1.0, |a, b| a * b as f64))
}

// ---------------- units ----------------

/// (dimension, factor to the base unit). Temperature is handled on its own.
fn unit(u: &str) -> Option<(&'static str, f64)> {
    let u = u.trim().trim_end_matches('.').to_lowercase().replace('²', "2").replace('³', "3");
    let u = u.as_str();
    Some(match u {
        "m" | "meter" | "meters" | "metre" | "metres" => ("length", 1.0),
        "km" | "kilometer" | "kilometers" | "kilometre" | "kilometres" => ("length", 1000.0),
        "cm" | "centimeter" | "centimeters" | "centimetre" | "centimetres" => ("length", 0.01),
        "mm" | "millimeter" | "millimeters" | "millimetre" | "millimetres" => ("length", 0.001),
        "um" | "µm" | "micrometer" | "micron" | "microns" => ("length", 1e-6),
        "nm" | "nanometer" | "nanometers" => ("length", 1e-9),
        "mi" | "mile" | "miles" => ("length", 1609.344),
        "yd" | "yard" | "yards" => ("length", 0.9144),
        "ft" | "foot" | "feet" | "'" => ("length", 0.3048),
        "in" | "inch" | "inches" | "\"" => ("length", 0.0254),
        "nmi" | "nautical mile" | "nautical miles" => ("length", 1852.0),
        "ly" | "light year" | "light years" | "light-year" | "light-years" => ("length", 9.4607304725808e15),
        "au" => ("length", 149_597_870_700.0),
        "kg" | "kilogram" | "kilograms" | "kilo" | "kilos" => ("mass", 1.0),
        "g" | "gram" | "grams" => ("mass", 0.001),
        "mg" | "milligram" | "milligrams" => ("mass", 1e-6),
        "t" | "tonne" | "tonnes" | "metric ton" | "metric tons" => ("mass", 1000.0),
        "lb" | "lbs" | "pound" | "pounds" => ("mass", 0.45359237),
        "oz" | "ounce" | "ounces" => ("mass", 0.028349523125),
        "st" | "stone" | "stones" => ("mass", 6.35029318),
        "ton" | "tons" | "short ton" | "short tons" => ("mass", 907.18474),
        "l" | "liter" | "liters" | "litre" | "litres" => ("volume", 1.0),
        "ml" | "milliliter" | "milliliters" | "millilitre" | "millilitres" => ("volume", 0.001),
        "m3" | "cubic meter" | "cubic meters" => ("volume", 1000.0),
        "gal" | "gallon" | "gallons" => ("volume", 3.785411784),
        "qt" | "quart" | "quarts" => ("volume", 0.946352946),
        "pt" | "pint" | "pints" => ("volume", 0.473176473),
        "cup" | "cups" => ("volume", 0.2365882365),
        "floz" | "fl oz" | "fluid ounce" | "fluid ounces" => ("volume", 0.0295735295625),
        "tbsp" | "tablespoon" | "tablespoons" => ("volume", 0.01478676478125),
        "tsp" | "teaspoon" | "teaspoons" => ("volume", 0.00492892159375),
        "m2" | "square meter" | "square meters" | "sq m" => ("area", 1.0),
        "km2" | "square kilometer" | "square kilometers" | "sq km" => ("area", 1e6),
        "cm2" | "square centimeter" | "square centimeters" => ("area", 1e-4),
        "ha" | "hectare" | "hectares" => ("area", 1e4),
        "acre" | "acres" => ("area", 4046.8564224),
        "ft2" | "sq ft" | "square foot" | "square feet" => ("area", 0.09290304),
        "in2" | "sq in" | "square inch" | "square inches" => ("area", 0.00064516),
        "mi2" | "sq mi" | "square mile" | "square miles" => ("area", 2_589_988.110336),
        "m/s" | "mps" | "meters per second" => ("speed", 1.0),
        "km/h" | "kmh" | "kph" | "kilometers per hour" => ("speed", 1.0 / 3.6),
        "mph" | "miles per hour" => ("speed", 0.44704),
        "knot" | "knots" | "kn" | "kt" => ("speed", 1852.0 / 3600.0),
        "ft/s" | "fps" | "feet per second" => ("speed", 0.3048),
        "s" | "sec" | "secs" | "second" | "seconds" => ("time", 1.0),
        "ms" | "millisecond" | "milliseconds" => ("time", 0.001),
        "min" | "mins" | "minute" | "minutes" => ("time", 60.0),
        "h" | "hr" | "hrs" | "hour" | "hours" => ("time", 3600.0),
        "day" | "days" | "d" => ("time", 86400.0),
        "week" | "weeks" | "wk" => ("time", 604800.0),
        "month" | "months" => ("time", 2_629_746.0),
        "year" | "years" | "yr" | "yrs" => ("time", 31_556_952.0),
        "b" | "byte" | "bytes" => ("data", 1.0),
        "bit" | "bits" => ("data", 0.125),
        "kb" | "kilobyte" | "kilobytes" => ("data", 1e3),
        "mb" | "megabyte" | "megabytes" => ("data", 1e6),
        "gb" | "gigabyte" | "gigabytes" => ("data", 1e9),
        "tb" | "terabyte" | "terabytes" => ("data", 1e12),
        "kib" => ("data", 1024.0),
        "mib" => ("data", 1048576.0),
        "gib" => ("data", 1073741824.0),
        "tib" => ("data", 1099511627776.0),
        "j" | "joule" | "joules" => ("energy", 1.0),
        "kj" | "kilojoule" | "kilojoules" => ("energy", 1000.0),
        "cal" | "calorie" | "calories" => ("energy", 4.184),
        "kcal" | "kilocalorie" | "kilocalories" | "food calorie" | "food calories" => ("energy", 4184.0),
        "wh" | "watt hour" | "watt hours" => ("energy", 3600.0),
        "kwh" | "kilowatt hour" | "kilowatt hours" => ("energy", 3.6e6),
        "btu" => ("energy", 1055.05585262),
        _ => return None,
    })
}

fn temp(u: &str) -> Option<char> {
    match u.trim().to_lowercase().trim_start_matches('°') {
        "c" | "celsius" | "centigrade" => Some('C'),
        "f" | "fahrenheit" => Some('F'),
        "k" | "kelvin" | "kelvins" => Some('K'),
        _ => None,
    }
}

pub fn convert_units(v: f64, from: &str, to: &str) -> Result<String, String> {
    if let (Some(a), Some(b)) = (temp(from), temp(to)) {
        let c = match a {
            'C' => v,
            'F' => (v - 32.0) * 5.0 / 9.0,
            _ => v - 273.15,
        };
        let r = match b {
            'C' => c,
            'F' => c * 9.0 / 5.0 + 32.0,
            _ => c + 273.15,
        };
        return Ok(format!("{} °{a} = {} °{b}", fmt_num(v), fmt_num((r * 100.0).round() / 100.0)).replace("°K", "K"));
    }
    let (da, fa) = unit(from).ok_or_else(|| format!("I don't know the unit `{from}`."))?;
    let (db, fb) = unit(to).ok_or_else(|| format!("I don't know the unit `{to}`."))?;
    if da != db {
        return Err(format!("`{from}` is a {da} unit and `{to}` is a {db} unit, so they can't be converted."));
    }
    let r = v * fa / fb;
    let shown = if r.abs() >= 0.01 || r == 0.0 { fmt_num((r * 1e6).round() / 1e6) } else { format!("{r:.4e}") };
    Ok(format!("{} {from} = {shown} {to}", fmt_num(v)))
}

// ---------------- time zones ----------------

fn zone(place: &str) -> Result<chrono_tz::Tz, String> {
    use std::str::FromStr;
    let p = place.trim();
    if let Ok(z) = chrono_tz::Tz::from_str(p) {
        return Ok(z);
    }
    let alias = match p.to_uppercase().as_str() {
        "UTC" | "GMT" | "Z" => "UTC",
        "EST" | "EDT" | "ET" | "EASTERN" => "America/New_York",
        "CST" | "CDT" | "CT" | "CENTRAL" => "America/Chicago",
        "MST" | "MDT" | "MT" | "MOUNTAIN" => "America/Denver",
        "PST" | "PDT" | "PT" | "PACIFIC" => "America/Los_Angeles",
        "AKST" | "ALASKA" => "America/Anchorage",
        "HST" | "HAWAII" => "Pacific/Honolulu",
        "BST" | "UK" | "ENGLAND" | "BRITAIN" => "Europe/London",
        "CET" | "CEST" => "Europe/Paris",
        "EET" => "Europe/Athens",
        "IST" | "INDIA" => "Asia/Kolkata",
        "JST" | "JAPAN" => "Asia/Tokyo",
        "KST" | "KOREA" => "Asia/Seoul",
        "AEST" | "AEDT" => "Australia/Sydney",
        "NEW YORK CITY" | "NYC" | "SF" | "SAN FRANCISCO" | "LA" => match p.to_uppercase().as_str() {
            "SF" | "SAN FRANCISCO" | "LA" => "America/Los_Angeles",
            _ => "America/New_York",
        },
        "BEIJING" | "CHINA" | "SHANGHAI" => "Asia/Shanghai",
        "DELHI" | "NEW DELHI" | "MUMBAI" | "BANGALORE" => "Asia/Kolkata",
        "WASHINGTON" | "WASHINGTON DC" | "BOSTON" | "MIAMI" | "ATLANTA" | "PHILADELPHIA" => "America/New_York",
        "SEATTLE" | "PORTLAND" | "LAS VEGAS" | "SAN DIEGO" => "America/Los_Angeles",
        "DALLAS" | "HOUSTON" | "AUSTIN" | "MINNEAPOLIS" => "America/Chicago",
        _ => "",
    };
    if !alias.is_empty() {
        return Ok(chrono_tz::Tz::from_str(alias).unwrap());
    }
    // A city name: the last part of a zone name, like Tokyo in Asia/Tokyo.
    let want = p.split(',').next().unwrap_or(p).trim().replace(' ', "_").to_lowercase();
    for z in chrono_tz::TZ_VARIANTS.iter() {
        if z.name().rsplit('/').next().map(|c| c.to_lowercase()) == Some(want.clone()) {
            return Ok(*z);
        }
    }
    Err(format!("I don't know the time zone for `{place}`. Try a big city nearby or a zone name like Europe/Berlin."))
}

fn current_time(place: &str) -> Result<String, String> {
    let now = chrono::Utc::now();
    if place.trim().is_empty() {
        let l = now.with_timezone(&chrono::Local);
        return Ok(format!("{} (this computer's time, UTC{})", l.format("%A, %B %-d, %Y, %-I:%M %p"), l.format("%:z")));
    }
    let z = zone(place)?;
    let t = now.with_timezone(&z);
    Ok(format!("{} in {} ({}, UTC{})", t.format("%A, %B %-d, %Y, %-I:%M %p"), place.trim(), z.name(), t.format("%:z")))
}

fn parse_clock(t: &str) -> Option<chrono::NaiveTime> {
    let s = t.trim().to_uppercase().replace('.', "");
    match s.as_str() {
        "NOON" => return chrono::NaiveTime::from_hms_opt(12, 0, 0),
        "MIDNIGHT" => return chrono::NaiveTime::from_hms_opt(0, 0, 0),
        _ => {}
    }
    // "15:00", "3 PM", "3:30pm", "15:00:10". chrono won't read an hour without minutes, so do it by hand.
    let (clock, half) = if let Some(c) = s.strip_suffix("AM") {
        (c.trim(), Some(false))
    } else if let Some(c) = s.strip_suffix("PM") {
        (c.trim(), Some(true))
    } else {
        (s.as_str(), None)
    };
    let mut parts = clock.split(':').map(|p| p.trim().parse::<u32>().ok());
    let h = parts.next()??;
    let m = parts.next().unwrap_or(Some(0))?;
    let sec = parts.next().unwrap_or(Some(0))?;
    if parts.next().is_some() {
        return None;
    }
    let h = match half {
        Some(pm) if (1..=12).contains(&h) => h % 12 + if pm { 12 } else { 0 },
        Some(_) => return None,
        None => h,
    };
    chrono::NaiveTime::from_hms_opt(h, m, sec)
}

fn convert_time(time: &str, from: &str, to: &str) -> Result<String, String> {
    use chrono::TimeZone;
    let (zf, zt) = (zone(from)?, zone(to)?);
    let t = time.trim();
    let today = chrono::Utc::now().with_timezone(&zf).date_naive();
    let dt = if let Ok(d) = chrono::NaiveDateTime::parse_from_str(t, "%Y-%m-%d %H:%M") {
        d
    } else if let Some((d, c)) = t.split_once(' ').and_then(|(d, c)| Some((chrono::NaiveDate::parse_from_str(d, "%Y-%m-%d").ok()?, parse_clock(c)?))) {
        d.and_time(c)
    } else {
        today.and_time(parse_clock(t).ok_or_else(|| format!("I couldn't read the time `{time}`. Try 15:00 or 3 PM."))?)
    };
    let start = zf.from_local_datetime(&dt).earliest().ok_or("That time doesn't exist there (the clocks skip it).")?;
    let end = start.with_timezone(&zt);
    Ok(format!(
        "{} in {} is {} in {}",
        start.format("%a %b %-d, %-I:%M %p"),
        from.trim(),
        end.format("%a %b %-d, %-I:%M %p"),
        to.trim()
    ))
}

// ---------------- internet tools ----------------

fn agent() -> ureq::Agent {
    ureq::AgentBuilder::new()
        .timeout_connect(std::time::Duration::from_secs(10))
        .timeout(std::time::Duration::from_secs(20))
        .user_agent("NewHorizon/0.7 (desktop app; plugins)")
        .build()
}

fn get_json(url: &str) -> Result<Value, String> {
    agent().get(url).call().map_err(|e| net_err(e))?.into_json::<Value>().map_err(|e| e.to_string())
}

fn net_err(e: ureq::Error) -> String {
    match e {
        ureq::Error::Status(404, _) => "Not found.".into(),
        ureq::Error::Status(c, _) => format!("The service answered with an error ({c}). Try again in a moment."),
        ureq::Error::Transport(t) => format!("Couldn't reach the service ({t}). Is the internet connected?"),
    }
}

fn enc(s: &str) -> String {
    url::form_urlencoded::byte_serialize(s.as_bytes()).collect()
}

fn weather(place: &str, days: f64) -> Result<String, String> {
    if place.trim().is_empty() {
        return Err("Say which place.".into());
    }
    let name = place.split(',').next().unwrap_or(place).trim();
    let g = get_json(&format!("https://geocoding-api.open-meteo.com/v1/search?name={}&count=10&language=en&format=json", enc(name)))?;
    let results = g["results"].as_array().cloned().unwrap_or_default();
    // "Paris, France" or "Portland, Maine": prefer a result whose country or region matches the rest.
    let hint = place.split_once(',').map(|(_, r)| r.trim().to_lowercase()).unwrap_or_default();
    let r = results
        .iter()
        .find(|r| !hint.is_empty() && [&r["country"], &r["admin1"], &r["country_code"]].iter().any(|v| v.as_str().is_some_and(|x| x.to_lowercase() == hint)))
        .or(results.first())
        .ok_or_else(|| format!("I couldn't find a place called `{place}`."))?;
    let (lat, lon) = (r["latitude"].as_f64().unwrap_or(0.0), r["longitude"].as_f64().unwrap_or(0.0));
    let where_ = [r["name"].as_str(), r["admin1"].as_str(), r["country"].as_str()].into_iter().flatten().collect::<Vec<_>>().join(", ");
    let n = days.clamp(1.0, 7.0) as u32;
    let f = get_json(&format!(
        "https://api.open-meteo.com/v1/forecast?latitude={lat}&longitude={lon}&current=temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=auto&forecast_days={n}"
    ))?;
    let c = &f["current"];
    let both = |x: Option<f64>| x.map(|t| format!("{:.0} °C ({:.0} °F)", t, t * 9.0 / 5.0 + 32.0)).unwrap_or_else(|| "?".into());
    let mut out = format!(
        "Weather in {where_}, now: {}, {}, feels like {}, humidity {}%, wind {:.0} km/h ({:.0} mph).\n",
        sky(c["weather_code"].as_i64()),
        both(c["temperature_2m"].as_f64()),
        both(c["apparent_temperature"].as_f64()),
        c["relative_humidity_2m"].as_f64().unwrap_or(0.0),
        c["wind_speed_10m"].as_f64().unwrap_or(0.0),
        c["wind_speed_10m"].as_f64().unwrap_or(0.0) / 1.609344
    );
    let d = &f["daily"];
    for i in 0..n as usize {
        let Some(date) = d["time"][i].as_str() else { break };
        out.push_str(&format!(
            "{date}: {}, high {}, low {}, {}% chance of rain or snow\n",
            sky(d["weather_code"][i].as_i64()),
            both(d["temperature_2m_max"][i].as_f64()),
            both(d["temperature_2m_min"][i].as_f64()),
            d["precipitation_probability_max"][i].as_f64().unwrap_or(0.0)
        ));
    }
    out.push_str("(Open-Meteo)");
    Ok(out)
}

fn sky(code: Option<i64>) -> &'static str {
    match code.unwrap_or(-1) {
        0 => "clear",
        1 => "mostly clear",
        2 => "partly cloudy",
        3 => "cloudy",
        45 | 48 => "fog",
        51 | 53 | 55 | 56 | 57 => "drizzle",
        61 | 63 | 80 | 81 => "rain",
        65 | 82 => "heavy rain",
        66 | 67 => "freezing rain",
        71 | 73 | 77 | 85 => "snow",
        75 | 86 => "heavy snow",
        95 => "thunderstorms",
        96 | 99 => "thunderstorms with hail",
        _ => "unknown",
    }
}

fn wiki_search(q: &str) -> Result<String, String> {
    let v = get_json(&format!("https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch={}&srlimit=8&format=json&utf8=1", enc(q)))?;
    let hits = v["query"]["search"].as_array().cloned().unwrap_or_default();
    if hits.is_empty() {
        return Ok(format!("No Wikipedia articles match `{q}`."));
    }
    Ok(hits
        .iter()
        .map(|h| format!("- {}: {}", h["title"].as_str().unwrap_or(""), strip_tags(h["snippet"].as_str().unwrap_or(""))))
        .collect::<Vec<_>>()
        .join("\n"))
}

fn wiki_read(title: &str) -> Result<String, String> {
    let v = get_json(&format!("https://en.wikipedia.org/w/api.php?action=query&prop=extracts&explaintext=1&redirects=1&titles={}&format=json&utf8=1", enc(title)))?;
    let pages = v["query"]["pages"].as_object().cloned().unwrap_or_default();
    let p = pages.values().next().ok_or("No such article.")?;
    if p.get("missing").is_some() {
        return Err(format!("Wikipedia has no article called `{title}`. Search first."));
    }
    let mut text = p["extract"].as_str().unwrap_or("").to_string();
    if text.chars().count() > 8000 {
        text = text.chars().take(8000).collect::<String>() + "\n[...]";
    }
    let t = p["title"].as_str().unwrap_or(title);
    Ok(format!("{t} (Wikipedia, https://en.wikipedia.org/wiki/{})\n\n{text}", t.replace(' ', "_")))
}

fn define(word: &str) -> Result<String, String> {
    let w = word.trim();
    if w.is_empty() {
        return Err("Which word?".into());
    }
    let v = match get_json(&format!("https://api.dictionaryapi.dev/api/v2/entries/en/{}", enc(w))) {
        Err(e) if e == "Not found." => return Ok(format!("The dictionary has no entry for `{w}`.")),
        r => r?,
    };
    let mut out = String::new();
    for e in v.as_array().cloned().unwrap_or_default().iter().take(2) {
        out.push_str(e["word"].as_str().unwrap_or(w));
        if let Some(p) = e["phonetic"].as_str() {
            out.push_str(&format!(" {p}"));
        }
        out.push('\n');
        for m in e["meanings"].as_array().cloned().unwrap_or_default() {
            out.push_str(&format!("({})\n", m["partOfSpeech"].as_str().unwrap_or("")));
            for d in m["definitions"].as_array().cloned().unwrap_or_default().iter().take(3) {
                out.push_str(&format!("- {}", d["definition"].as_str().unwrap_or("")));
                if let Some(x) = d["example"].as_str() {
                    out.push_str(&format!(" Example: \"{x}\""));
                }
                out.push('\n');
            }
            let syn: Vec<&str> = m["synonyms"].as_array().map(|a| a.iter().filter_map(|s| s.as_str()).take(6).collect()).unwrap_or_default();
            if !syn.is_empty() {
                out.push_str(&format!("  Synonyms: {}\n", syn.join(", ")));
            }
        }
    }
    Ok(out.trim_end().to_string())
}

fn currency(amount: f64, from: &str, to: &str) -> Result<String, String> {
    let (f, t) = (from.trim().to_uppercase(), to.trim().to_uppercase());
    if f.len() != 3 || t.len() != 3 {
        return Err("Use 3-letter currency codes, like USD, EUR or JPY.".into());
    }
    if f == t {
        return Ok(format!("{} {f} = {} {t}", fmt_num(amount), fmt_num(amount)));
    }
    let v = get_json(&format!("https://api.frankfurter.dev/v1/latest?base={f}&symbols={t}"))
        .map_err(|e| if e == "Not found." { format!("The European Central Bank doesn't list {f} or {t}.") } else { e })?;
    let rate = v["rates"][&t].as_f64().ok_or_else(|| format!("The European Central Bank doesn't list {t}."))?;
    Ok(format!(
        "{} {f} = {:.2} {t} (rate {} on {}, European Central Bank via Frankfurter)",
        fmt_num(amount),
        amount * rate,
        fmt_num((rate * 1e6).round() / 1e6),
        v["date"].as_str().unwrap_or("today")
    ))
}

pub fn strip_tags(html: &str) -> String {
    let re = regex::Regex::new(r"(?s)<[^>]*>").unwrap();
    decode(&re.replace_all(html, ""))
}

fn decode(s: &str) -> String {
    let mut t = s.replace("&nbsp;", " ").replace("&quot;", "\"").replace("&#39;", "'").replace("&apos;", "'").replace("&lt;", "<").replace("&gt;", ">").replace("&mdash;", "—").replace("&ndash;", "–").replace("&hellip;", "…");
    let re = regex::Regex::new(r"&#(x?)([0-9a-fA-F]+);").unwrap();
    t = re
        .replace_all(&t, |c: &regex::Captures| {
            let n = if c[1].is_empty() { c[2].parse::<u32>().ok() } else { u32::from_str_radix(&c[2], 16).ok() };
            n.and_then(char::from_u32).map(String::from).unwrap_or_default()
        })
        .into_owned();
    t.replace("&amp;", "&")
}

/// A web page's readable text: scripts, styles and navigation dropped, block tags turned into lines.
pub fn page_text(html: &str) -> String {
    let drop = regex::Regex::new(r"(?is)<(script|style|noscript|svg|nav|footer|header|form|template)\b.*?</\s*(script|style|noscript|svg|nav|footer|header|form|template)\s*>").unwrap();
    let t = drop.replace_all(html, " ");
    let t = regex::Regex::new(r"(?s)<!--.*?-->").unwrap().replace_all(&t, " ");
    let t = regex::Regex::new(r"(?i)<\s*(br|/p|/div|/li|/h[1-6]|/tr|/section|/article)\b[^>]*>").unwrap().replace_all(&t, "\n");
    let t = regex::Regex::new(r"(?i)<\s*li\b[^>]*>").unwrap().replace_all(&t, "- ");
    let t = strip_tags(&t);
    let mut out = String::new();
    let mut blank = 0;
    for line in t.lines() {
        let l = line.split_whitespace().collect::<Vec<_>>().join(" ");
        if l.is_empty() {
            blank += 1;
            if blank == 1 && !out.is_empty() {
                out.push('\n');
            }
        } else {
            blank = 0;
            out.push_str(&l);
            out.push('\n');
        }
    }
    out.trim().to_string()
}

fn read_page(url: &str) -> Result<String, String> {
    let u = url::Url::parse(url.trim()).map_err(|_| "Give the page's full address, starting with https://".to_string())?;
    if u.scheme() != "http" && u.scheme() != "https" {
        return Err("Only http and https pages can be read.".into());
    }
    // Public addresses only (also after redirects): never this computer or the local network, which a
    // page the model read could otherwise point it at (websearch.rs public_agent).
    let host = u.host_str().unwrap_or("").trim_matches(|c| c == '[' || c == ']').trim_end_matches('.').to_ascii_lowercase();
    if host == "localhost" || host.ends_with(".localhost") || host.ends_with(".local") || host.parse::<std::net::IpAddr>().is_ok_and(|ip| !crate::websearch::public_ip(ip)) {
        return Err("Only pages on the public internet can be read.".into());
    }
    let public = crate::websearch::public_agent(std::time::Duration::from_secs(10), std::time::Duration::from_secs(20), 5);
    let resp = public.get(u.as_str()).set("User-Agent", "NewHorizon/0.7 (desktop app; plugins)").call().map_err(|e| match e {
        ureq::Error::Transport(t) if t.to_string().contains("not a public address") => "Only pages on the public internet can be read.".to_string(),
        e => net_err(e),
    })?;
    let kind = resp.header("content-type").unwrap_or("").to_lowercase();
    let mut body = String::new();
    use std::io::Read;
    resp.into_reader().take(3_000_000).read_to_string(&mut body).map_err(|_| "That page isn't text (it may be a file or picture).".to_string())?;
    let title = regex::Regex::new(r"(?is)<title[^>]*>(.*?)</title>").unwrap().captures(&body).map(|c| decode(c[1].trim())).unwrap_or_default();
    let text = if kind.contains("html") || body.trim_start().starts_with('<') { page_text(&body) } else { body };
    let mut text: String = text.chars().take(20_000).collect();
    if text.chars().count() == 20_000 {
        text.push_str("\n[...]");
    }
    Ok(if title.is_empty() { text } else { format!("{title}\n{u}\n\n{text}") })
}

// ---------------- notes ----------------

fn notes_file() -> Result<PathBuf, String> {
    let d = data_dir()?.join("plugin-data");
    std::fs::create_dir_all(&d).map_err(|e| e.to_string())?;
    Ok(d.join("notes.json"))
}

fn notes(tool: &str, title: &str, text: &str) -> Result<String, String> {
    let _w = WRITE.lock().unwrap_or_else(|e| e.into_inner());
    let path = notes_file()?;
    let mut all: BTreeMap<String, String> = std::fs::read_to_string(&path).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default();
    let key = all.keys().find(|k| k.eq_ignore_ascii_case(title.trim())).cloned();
    let save = |all: &BTreeMap<String, String>| -> Result<(), String> {
        let tmp = path.with_extension("json.tmp");
        std::fs::write(&tmp, serde_json::to_string_pretty(all).unwrap()).map_err(|e| e.to_string())?;
        std::fs::rename(&tmp, &path).map_err(|e| e.to_string())
    };
    match tool {
        "save_note" => {
            if title.trim().is_empty() {
                return Err("Give the note a title.".into());
            }
            if let Some(k) = key {
                all.remove(&k);
            }
            all.insert(title.trim().to_string(), text.to_string());
            save(&all)?;
            Ok(format!("Saved the note \"{}\".", title.trim()))
        }
        "list_notes" => Ok(if all.is_empty() { "No notes yet.".into() } else { all.keys().map(|k| format!("- {k}")).collect::<Vec<_>>().join("\n") }),
        "read_note" => key.map(|k| format!("{k}\n\n{}", all[&k])).ok_or_else(|| format!("There's no note called \"{title}\".")),
        "delete_note" => {
            let k = key.ok_or_else(|| format!("There's no note called \"{title}\"."))?;
            all.remove(&k);
            save(&all)?;
            Ok(format!("Deleted the note \"{k}\"."))
        }
        _ => Err("Unknown notes tool.".into()),
    }
}

// ---------------- Plugin Maker ----------------

/// Runs a made plugin as an MCP server over stdin/stdout: `node runner.js plugin.js`.
pub const PLUGIN_RUNNER: &str = r#"// New Horizon plugin runner: turns a plugin file's tools into an MCP server (stdio).
'use strict';
const path = require('path');
const readline = require('readline');
let plugin;
try { plugin = require(path.resolve(process.argv[2])); } catch (e) { process.stderr.write('The plugin file has an error: ' + (e && e.stack || e) + '\n'); process.exit(1); }
const tools = (plugin && Array.isArray(plugin.tools)) ? plugin.tools : [];
const send = (m) => process.stdout.write(JSON.stringify(m) + '\n');
const listed = () => tools.map((t) => ({
  name: String(t.name),
  description: String(t.description || ''),
  inputSchema: { type: 'object', properties: t.parameters || {}, required: Array.isArray(t.required) ? t.required : [] },
}));
const rl = readline.createInterface({ input: process.stdin });
rl.on('line', async (line) => {
  let m; try { m = JSON.parse(line); } catch { return; }
  if (m.id === undefined || m.id === null) return;
  const reply = (result) => send({ jsonrpc: '2.0', id: m.id, result });
  try {
    if (m.method === 'initialize') return reply({ protocolVersion: (m.params && m.params.protocolVersion) || '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: plugin.name || 'made-plugin', version: '1.0.0' } });
    if (m.method === 'tools/list') return reply({ tools: listed() });
    if (m.method === 'ping') return reply({});
    if (m.method === 'tools/call') {
      const t = tools.find((x) => x.name === (m.params && m.params.name));
      if (!t) return reply({ content: [{ type: 'text', text: 'No such tool.' }], isError: true });
      try {
        let out = await t.run((m.params && m.params.arguments) || {});
        if (typeof out !== 'string') out = JSON.stringify(out, null, 2);
        return reply({ content: [{ type: 'text', text: out === undefined ? 'Done.' : out }] });
      } catch (e) {
        return reply({ content: [{ type: 'text', text: 'Error: ' + (e && e.message || e) }], isError: true });
      }
    }
    send({ jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'Method not found' } });
  } catch (e) {
    send({ jsonrpc: '2.0', id: m.id, error: { code: -32603, message: String(e && e.message || e) } });
  }
});
"#;

pub fn slug(name: &str) -> String {
    let s: String = name.trim().to_lowercase().chars().map(|c| if c.is_ascii_alphanumeric() { c } else { '-' }).collect();
    let s = s.split('-').filter(|p| !p.is_empty()).collect::<Vec<_>>().join("-");
    let s: String = s.chars().take(40).collect();
    if s.is_empty() {
        "my-plugin".into()
    } else {
        s
    }
}

pub fn made_dir(data: &Path) -> PathBuf {
    data.join("made-plugins")
}

/// Writes a plugin the AI made, adds it to mcp.json (switched on) and checks that it starts.
fn make_plugin(name: &str, description: &str, code: &str) -> Result<String, String> {
    if code.trim().is_empty() || !code.contains("tools") {
        return Err("The code must export tools: module.exports = { tools: [ ... ] }".into());
    }
    let data = data_dir()?;
    let id = slug(name);
    let dir = made_dir(data);
    std::fs::create_dir_all(dir.join(&id)).map_err(|e| e.to_string())?;
    std::fs::write(dir.join("runner.js"), PLUGIN_RUNNER).map_err(|e| e.to_string())?;
    std::fs::write(dir.join(&id).join("plugin.js"), code).map_err(|e| e.to_string())?;
    let server = format!("made-{id}");
    let cfg = crate::mcp::ServerConfig {
        command: "node".into(),
        args: vec!["{data}/made-plugins/runner.js".into(), format!("{{data}}/made-plugins/{id}/plugin.js")],
        env: Default::default(),
        disabled: false,
    };
    // Start it once, so a mistake comes back to the AI now (it can fix the code and call again).
    let started = crate::mcp::Server::start(&cfg).map_err(|e| format!("The plugin was saved but doesn't start yet, so it wasn't switched on. Fix the code and call create_plugin again with the same name. The error: {e}"))?;
    let names: Vec<String> = started.tools.iter().filter_map(|t| t["name"].as_str().map(String::from)).collect();
    drop(started);
    if names.is_empty() {
        return Err("The plugin starts but has no tools. Check module.exports = { tools: [ ... ] }.".into());
    }
    let _w = WRITE.lock().unwrap_or_else(|e| e.into_inner());
    let path = config_dir()?.join("mcp.json");
    let text = crate::store::read_file(&path).unwrap_or_default();
    let meta = json!({ "name": name.trim(), "about": description.trim(), "icon": "🛠️", "source": "made" });
    let next = crate::catalog::put_server(&text, &server, &cfg, meta)?;
    crate::store::write_file(&path, next.as_bytes(), false).map_err(|e| e.to_string())?;
    Ok(format!(
        "Made the plugin \"{}\" with these tools: {}. It's switched on and listed under Your plugins; its tools can be used from the next message.",
        name.trim(),
        names.join(", ")
    ))
}

fn list_made() -> Result<String, String> {
    let dir = made_dir(data_dir()?);
    let mut v: Vec<String> = std::fs::read_dir(&dir).map(|rd| rd.flatten().filter(|e| e.path().is_dir()).map(|e| e.file_name().to_string_lossy().to_string()).collect()).unwrap_or_default();
    v.sort();
    Ok(if v.is_empty() { "No plugins made yet.".into() } else { v.iter().map(|n| format!("- {n}")).collect::<Vec<_>>().join("\n") })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn calculator() {
        let c = |e: &str| calc(e).unwrap();
        assert_eq!(c("2+3*4"), 14.0);
        assert_eq!(c("(2+3)*4"), 20.0);
        assert_eq!(c("2^3^2"), 512.0);
        assert_eq!(c("-2^2"), -4.0);
        assert_eq!(c("sqrt(81)/3"), 3.0);
        assert_eq!(c("12% * 80"), 9.6);
        assert_eq!(c("10 % 3"), 1.0);
        assert_eq!(c("5!"), 120.0);
        assert_eq!(c("2pi").to_string(), std::f64::consts::TAU.to_string());
        assert!((c("sin(30)") - 0.5).abs() < 1e-12);
        assert_eq!(c("1,000 * 3"), 3000.0);
        assert_eq!(c("3 × 4 ÷ 2"), 6.0);
        assert_eq!(c("1e3 + 1"), 1001.0);
        assert!(calc("2 +").is_err() && calc("foo(2)").is_err() && calc("(1").is_err() && calc("2 $ 3").is_err());
        assert_eq!(fmt_num(0.1 + 0.2), "0.3");
        assert_eq!(fmt_num(1.0 / 0.0), "That doesn't have a finite answer (for example, dividing by zero).");
        assert_eq!(fmt_num(1234567.0), "1234567");
    }

    #[test]
    fn units() {
        assert_eq!(convert_units(5.0, "miles", "km").unwrap(), "5 miles = 8.04672 km");
        assert_eq!(convert_units(212.0, "F", "C").unwrap(), "212 °F = 100 °C");
        assert_eq!(convert_units(0.0, "C", "K").unwrap(), "0 °C = 273.15 K");
        assert_eq!(convert_units(2.0, "cups", "ml").unwrap(), "2 cups = 473.176473 ml");
        assert_eq!(convert_units(1.0, "GB", "MB").unwrap(), "1 GB = 1000 MB");
        assert!(convert_units(1.0, "kg", "km").unwrap_err().contains("mass"));
        assert!(convert_units(1.0, "zorks", "km").is_err());
    }

    #[test]
    fn time_zones() {
        assert_eq!(zone("Tokyo").unwrap().name(), "Asia/Tokyo");
        assert_eq!(zone("new york").unwrap().name(), "America/New_York");
        assert_eq!(zone("PST").unwrap().name(), "America/Los_Angeles");
        assert_eq!(zone("Europe/Berlin").unwrap().name(), "Europe/Berlin");
        assert!(zone("Atlantis").is_err());
        let r = convert_time("2026-01-15 15:00", "New York", "Tokyo").unwrap();
        assert!(r.contains("Thu Jan 15, 3:00 PM in New York is Fri Jan 16, 5:00 AM in Tokyo"), "{r}");
        assert!(convert_time("3 PM", "London", "UTC").unwrap().contains("PM in UTC"));
        assert_eq!(parse_clock("12 am"), chrono::NaiveTime::from_hms_opt(0, 0, 0));
        assert_eq!(parse_clock("3:30 p.m."), chrono::NaiveTime::from_hms_opt(15, 30, 0));
        assert!(parse_clock("13 PM").is_none() && parse_clock("soon").is_none());
        assert!(current_time("Paris").unwrap().contains("Europe/Paris"));
        assert!(current_time("").unwrap().contains("this computer"));
    }

    #[test]
    fn web_page_text() {
        let html = "<html><head><title>Hi &amp; bye</title><style>x{}</style><script>var a=1;</script></head><body><nav>Menu</nav><h1>Title</h1><p>One&nbsp;two &#8212; three</p><ul><li>A</li><li>B</li></ul></body></html>";
        let t = page_text(html);
        assert!(!t.contains("var a") && !t.contains("Menu") && !t.contains("x{}"), "{t}");
        assert!(t.contains("Title\nOne two — three") && t.contains("- A\n- B"), "{t}");
    }

    #[test]
    fn every_builtin_lists_tools() {
        for id in IDS {
            let t = tools(id).unwrap();
            assert!(!t.is_empty());
            for x in t {
                assert!(x["name"].as_str().unwrap().chars().all(|c| c.is_ascii_alphanumeric() || c == '_'));
                assert_eq!(x["inputSchema"]["type"], "object");
            }
        }
        assert!(tools("nope").is_none());
        assert_eq!(slug("  Dice Roller!! v2 "), "dice-roller-v2");
        assert_eq!(slug("??"), "my-plugin");
    }

    /// Notes and the Plugin Maker, in a temporary app folder. The maker part needs Node.js: it runs
    /// where the app's own Node.js was fetched (NH_RUNTIME_TEST, CI) or node is installed.
    #[test]
    fn notes_and_plugin_maker() {
        let base = std::env::var_os("NH_RUNTIME_TEST").map(PathBuf::from).unwrap_or_else(|| std::env::temp_dir().join(format!("nh-builtin-{}", std::process::id())));
        let cfg = base.join("config");
        std::fs::create_dir_all(&cfg).unwrap();
        init(base.clone(), cfg.clone());
        crate::runtimes::init(base.clone());
        let base = data_dir().unwrap().to_path_buf();
        notes("delete_note", "Shopping", "").ok();
        assert!(notes("save_note", "Shopping", "eggs, milk").unwrap().contains("Saved"));
        assert!(notes("list_notes", "", "").unwrap().contains("- Shopping"));
        assert!(notes("read_note", "shopping", "").unwrap().contains("eggs, milk"));
        assert!(notes("delete_note", "SHOPPING", "").unwrap().contains("Deleted"));
        assert!(notes("read_note", "Shopping", "").is_err());
        let node_ok = crate::runtimes::ready(&base, crate::runtimes::Kind::Node) || crate::mcp::has_program("node");
        if !node_ok {
            assert!(std::env::var_os("NH_RUNTIME_TEST").is_none(), "Node.js should be ready in this test");
            return;
        }
        let code = r#"module.exports = { tools: [ { name: "add", description: "Adds", parameters: { a: { type: "number" }, b: { type: "number" } }, required: ["a","b"], run: async ({a, b}) => String(a + b) }, { name: "boom", description: "Fails", run: () => { throw new Error("nope"); } } ] };"#;
        let r = make_plugin("Adder", "Adds numbers", code).unwrap();
        assert!(r.contains("add, boom"), "{r}");
        let text = std::fs::read_to_string(cfg.join("mcp.json")).unwrap();
        let c: crate::mcp::Config = serde_json::from_str(&text).unwrap();
        let s = crate::mcp::Server::start(&c.servers["made-adder"]).unwrap();
        assert_eq!(s.call_tool("add", json!({ "a": 2, "b": 40 })).unwrap().trim(), "42");
        assert!(s.call_tool("boom", json!({})).unwrap_err().contains("nope"));
        let v: Value = serde_json::from_str(&text).unwrap();
        assert_eq!(v["plugins"]["made-adder"]["source"], "made");
        let bad = make_plugin("Broken", "x", "module.exports = { tools: [ syntax error").unwrap_err();
        assert!(bad.contains("doesn't start"), "{bad}");
        assert!(list_made().unwrap().contains("adder"));
    }

    /// The internet tools against the real services (CI only: NH_NET_TEST).
    #[test]
    fn internet_tools() {
        if std::env::var_os("NH_NET_TEST").is_none() {
            return;
        }
        let w = call("weather", "weather", &json!({ "place": "Paris, France", "days": 2 })).unwrap();
        println!("{w}");
        assert!(w.contains("Paris") && w.contains("°C"));
        let s = call("wikipedia", "search_wikipedia", &json!({ "query": "Apollo 11" })).unwrap();
        assert!(s.contains("Apollo 11"), "{s}");
        let a = call("wikipedia", "read_wikipedia", &json!({ "title": "Apollo 11" })).unwrap();
        assert!(a.contains("Armstrong"), "{a}");
        let d = call("dictionary", "define_word", &json!({ "word": "serendipity" })).unwrap();
        println!("{d}");
        assert!(d.contains("noun"));
        let c = call("currency", "convert_currency", &json!({ "amount": 100, "from": "usd", "to": "EUR" })).unwrap();
        println!("{c}");
        assert!(c.contains("EUR") && c.contains("European Central Bank"));
        let p = call("webpage", "read_web_page", &json!({ "url": "https://example.com" })).unwrap();
        assert!(p.contains("Example Domain"), "{p}");
    }
}
