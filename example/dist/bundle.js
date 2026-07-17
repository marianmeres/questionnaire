const SUPPORTED_OPERATORS = new Set([
    "eq",
    "neq",
    "gt",
    "gte",
    "lt",
    "lte",
    "in",
    "nin",
    "contains",
    "ncontains",
    "like",
    "nlike",
    "match",
    "nmatch",
    "is",
    "nis"
]);
function scalarEq(a, b) {
    if (a === null || a === undefined || b === null || b === undefined) return false;
    return String(a) === String(b);
}
function toNumber(v) {
    if (typeof v === "number") return v;
    if (v === null || v === undefined || v === "") return NaN;
    return Number(v);
}
function toList(value) {
    if (Array.isArray(value)) return value;
    if (typeof value === "string") return value.split(",").map((s)=>s.trim());
    return [
        value
    ];
}
function likeToRegExp(pattern) {
    const src = pattern.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replaceAll("%", ".*").replaceAll("_", ".");
    return new RegExp(`^${src}$`, "i");
}
function evalIn(actual, value) {
    const list = toList(value);
    if (Array.isArray(actual)) {
        return actual.some((a)=>list.some((v)=>scalarEq(a, v)));
    }
    return list.some((v)=>scalarEq(actual, v));
}
function evalContains(actual, value) {
    if (Array.isArray(actual)) return actual.some((a)=>scalarEq(a, value));
    if (typeof actual === "string") {
        return actual.toLowerCase().includes(String(value).toLowerCase());
    }
    return false;
}
function evalIs(actual, value) {
    const v = typeof value === "string" ? value.toLowerCase() : value;
    if (v === null || v === "null") return actual === null || actual === undefined;
    if (v === true || v === "true") return actual === true;
    if (v === false || v === "false") return actual === false;
    throw new TypeError(`Unsupported "is" comparison value (expecting null|true|false): ${value}`);
}
function evaluateExpression(expression, values) {
    const { key, operator, value } = expression;
    const actual = values?.[key];
    switch(operator){
        case "eq":
            return scalarEq(actual, value);
        case "neq":
            return !scalarEq(actual, value);
        case "gt":
            return toNumber(actual) > toNumber(value);
        case "gte":
            return toNumber(actual) >= toNumber(value);
        case "lt":
            return toNumber(actual) < toNumber(value);
        case "lte":
            return toNumber(actual) <= toNumber(value);
        case "in":
            return evalIn(actual, value);
        case "nin":
            return !evalIn(actual, value);
        case "contains":
            return evalContains(actual, value);
        case "ncontains":
            return !evalContains(actual, value);
        case "like":
            if (actual === null || actual === undefined) return false;
            return likeToRegExp(String(value)).test(String(actual));
        case "nlike":
            if (actual === null || actual === undefined) return true;
            return !likeToRegExp(String(value)).test(String(actual));
        case "match":
            if (actual === null || actual === undefined) return false;
            return new RegExp(String(value), "i").test(String(actual));
        case "nmatch":
            if (actual === null || actual === undefined) return true;
            return !new RegExp(String(value), "i").test(String(actual));
        case "is":
            return evalIs(actual, value);
        case "nis":
            return !evalIs(actual, value);
        default:
            throw new TypeError(`Unsupported condition operator "${operator}"`);
    }
}
function join(a, b, op) {
    switch(op){
        case "and":
            return a && b;
        case "or":
            return a || b;
        case "andNot":
            return a && !b;
        case "orNot":
            return a || !b;
        default:
            throw new TypeError(`Unknown condition join operator "${op}"`);
    }
}
function isEmptyGroup(dump) {
    return dump.every((item)=>!item?.expression && Array.isArray(item?.condition) && isEmptyGroup(item.condition));
}
function evaluateCondition(dump, values) {
    if (!dump?.length) return true;
    let acc = undefined;
    let pendingJoin = "and";
    for (const item of dump){
        let current;
        if (item?.expression) {
            current = evaluateExpression(item.expression, values);
        } else if (item?.condition) {
            if (isEmptyGroup(item.condition)) continue;
            current = evaluateCondition(item.condition, values);
        } else {
            throw new TypeError(`Invalid condition item (expecting "expression" or "condition"): ${JSON.stringify(item)}`);
        }
        acc = acc === undefined ? current : join(acc, current, pendingJoin);
        pendingJoin = item.operator ?? "and";
    }
    return acc ?? true;
}
const FIELD_TYPES = new Set([
    "text",
    "number",
    "boolean",
    "choice",
    "choices",
    "date"
]);
const RULES_BY_TYPE = {
    text: new Set([
        "minLength",
        "maxLength",
        "pattern",
        "format"
    ]),
    number: new Set([
        "minimum",
        "maximum"
    ]),
    boolean: new Set([]),
    date: new Set([
        "minimum",
        "maximum"
    ]),
    choice: new Set([]),
    choices: new Set([
        "minItems",
        "maxItems"
    ])
};
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
function isFilled(value) {
    if (value === undefined || value === null) return false;
    if (typeof value === "string") return value !== "";
    if (Array.isArray(value)) return value.length > 0;
    return true;
}
function normalizeValue(field, value) {
    if (field.type === "text" && typeof value === "string") return value.trim();
    return value;
}
function err(field, rule, message, params) {
    return {
        field,
        rule,
        message,
        ...params ? {
            params
        } : {}
    };
}
function isScalar(v) {
    return typeof v === "string" || typeof v === "number" || typeof v === "boolean";
}
function toTime(v) {
    if (typeof v !== "string" || v === "") return NaN;
    return Date.parse(v);
}
function ownValue(values, name) {
    return Object.hasOwn(values ?? {}, name) ? values[name] : undefined;
}
function blank() {
    return Object.create(null);
}
function validateFieldValue(field, value) {
    const { name, type, required, options, validate: rules = {} } = field;
    value = normalizeValue(field, value);
    if (!isFilled(value)) {
        return required ? [
            err(name, "required", "Required")
        ] : [];
    }
    const errors = [];
    switch(type){
        case "text":
            {
                if (typeof value !== "string") {
                    return [
                        err(name, "type", "Must be a string", {
                            type
                        })
                    ];
                }
                break;
            }
        case "number":
            {
                if (typeof value !== "number" || Number.isNaN(value)) {
                    return [
                        err(name, "type", "Must be a number", {
                            type
                        })
                    ];
                }
                break;
            }
        case "boolean":
            {
                if (typeof value !== "boolean") {
                    return [
                        err(name, "type", "Must be a boolean", {
                            type
                        })
                    ];
                }
                break;
            }
        case "date":
            {
                if (typeof value !== "string" || Number.isNaN(Date.parse(value))) {
                    return [
                        err(name, "type", "Must be a valid date string", {
                            type
                        })
                    ];
                }
                break;
            }
        case "choice":
            {
                if (!isScalar(value) || !options?.some((o)=>o.value === value)) {
                    return [
                        err(name, "options", "Must be one of the allowed options", {
                            allowed: options?.map((o)=>o.value)
                        })
                    ];
                }
                break;
            }
        case "choices":
            {
                if (!Array.isArray(value)) {
                    return [
                        err(name, "type", "Must be an array of values", {
                            type
                        })
                    ];
                }
                const invalid = value.filter((v)=>!isScalar(v) || !options?.some((o)=>o.value === v));
                if (invalid.length) {
                    return [
                        err(name, "options", "Must only contain allowed options", {
                            allowed: options?.map((o)=>o.value),
                            invalid
                        })
                    ];
                }
                break;
            }
    }
    if (typeof value === "string") {
        if (rules.minLength !== undefined && value.length < rules.minLength) {
            errors.push(err(name, "minLength", `Must be at least ${rules.minLength} characters`, {
                minLength: rules.minLength
            }));
        }
        if (rules.maxLength !== undefined && value.length > rules.maxLength) {
            errors.push(err(name, "maxLength", `Must be at most ${rules.maxLength} characters`, {
                maxLength: rules.maxLength
            }));
        }
        if (rules.pattern !== undefined && !new RegExp(rules.pattern).test(value)) {
            errors.push(err(name, "pattern", "Must match the required pattern", {
                pattern: rules.pattern
            }));
        }
        if (rules.format === "email" && !EMAIL_RE.test(value)) {
            errors.push(err(name, "format", "Must be a valid email address", {
                format: "email"
            }));
        }
        if (rules.format === "url" && !URL.canParse(value)) {
            errors.push(err(name, "format", "Must be a valid URL", {
                format: "url"
            }));
        }
    }
    if (type === "number" && typeof value === "number") {
        if (rules.minimum !== undefined && value < Number(rules.minimum)) {
            errors.push(err(name, "minimum", `Must be at least ${rules.minimum}`, {
                minimum: rules.minimum
            }));
        }
        if (rules.maximum !== undefined && value > Number(rules.maximum)) {
            errors.push(err(name, "maximum", `Must be at most ${rules.maximum}`, {
                maximum: rules.maximum
            }));
        }
    }
    if (type === "date" && typeof value === "string") {
        const t = Date.parse(value);
        if (rules.minimum !== undefined && t < toTime(rules.minimum)) {
            errors.push(err(name, "minimum", `Must not be before ${rules.minimum}`, {
                minimum: rules.minimum
            }));
        }
        if (rules.maximum !== undefined && t > toTime(rules.maximum)) {
            errors.push(err(name, "maximum", `Must not be after ${rules.maximum}`, {
                maximum: rules.maximum
            }));
        }
    }
    if (Array.isArray(value)) {
        if (rules.minItems !== undefined && value.length < rules.minItems) {
            errors.push(err(name, "minItems", `Must have at least ${rules.minItems} items`, {
                minItems: rules.minItems
            }));
        }
        if (rules.maxItems !== undefined && value.length > rules.maxItems) {
            errors.push(err(name, "maxItems", `Must have at most ${rules.maxItems} items`, {
                maxItems: rules.maxItems
            }));
        }
    }
    return errors;
}
function effectiveAnswers(config, values, fieldVisibility) {
    const out = blank();
    for (const step of config.steps){
        for (const field of step.fields){
            const value = normalizeValue(field, ownValue(values, field.name));
            if (fieldVisibility[field.name] && isFilled(value)) {
                out[field.name] = value;
            }
        }
    }
    return out;
}
function resolveVisibility(config, values) {
    const steps = blank();
    const fields = blank();
    let total = 0;
    for (const step of config.steps){
        steps[step.id] = true;
        for (const field of step.fields){
            fields[field.name] = true;
            total++;
        }
    }
    const maxIterations = total + config.steps.length + 2;
    for(let i = 0; i < maxIterations; i++){
        let changed = false;
        const effective = effectiveAnswers(config, values, fields);
        for (const step of config.steps){
            const stepVisible = evaluateCondition(step.showIf, effective);
            if (steps[step.id] !== stepVisible) {
                steps[step.id] = stepVisible;
                changed = true;
            }
            for (const field of step.fields){
                const fieldVisible = stepVisible && evaluateCondition(field.showIf, effective);
                if (fields[field.name] !== fieldVisible) {
                    fields[field.name] = fieldVisible;
                    changed = true;
                }
            }
        }
        if (!changed) break;
    }
    return {
        steps,
        fields
    };
}
function extractAnswers(config, values, visibility) {
    visibility ??= resolveVisibility(config, values);
    return effectiveAnswers(config, values, visibility.fields);
}
function validateAnswers(config, values, options) {
    const visibility = resolveVisibility(config, values);
    const errors = [];
    for (const step of config.steps){
        for (const field of step.fields){
            if (visibility.fields[field.name]) {
                errors.push(...validateFieldValue(field, ownValue(values, field.name)));
            }
        }
    }
    if (options?.validate) {
        const res = options.validate(effectiveAnswers(config, values, visibility.fields));
        if (typeof res === "string") {
            errors.push(err(null, "custom", res));
        } else if (Array.isArray(res)) {
            errors.push(...res.map((m)=>err(null, "custom", m)));
        }
    }
    return errors;
}
class QuestionnaireConfigError extends Error {
    name = "QuestionnaireConfigError";
    issues;
    constructor(issues){
        super(`Invalid questionnaire config (${issues.length} issue${issues.length === 1 ? "" : "s"}):\n` + issues.map((i)=>`- ${i.path}: ${i.message}`).join("\n"));
        this.issues = issues;
    }
}
function validateConditionDump(dump, path, knownNames, issues) {
    if (!Array.isArray(dump)) {
        issues.push({
            path,
            message: "Condition must be an array"
        });
        return;
    }
    dump.forEach((item, i)=>{
        const p = `${path}[${i}]`;
        if (!item || typeof item !== "object") {
            issues.push({
                path: p,
                message: "Condition item must be an object"
            });
            return;
        }
        const hasExpr = item.expression !== undefined && item.expression !== null;
        const hasCond = item.condition !== undefined && item.condition !== null;
        if (hasExpr === hasCond) {
            issues.push({
                path: p,
                message: 'Condition item must have exactly one of "expression" or "condition"'
            });
            return;
        }
        if (item.operator !== undefined && ![
            "and",
            "or",
            "andNot",
            "orNot"
        ].includes(item.operator)) {
            issues.push({
                path: `${p}.operator`,
                message: `Unknown join operator "${item.operator}"`
            });
        }
        if (hasCond) {
            validateConditionDump(item.condition, `${p}.condition`, knownNames, issues);
            return;
        }
        const expr = item.expression;
        if (typeof expr?.key !== "string" || !expr.key) {
            issues.push({
                path: `${p}.expression.key`,
                message: "Expression key must be a non-empty string"
            });
        } else if (!knownNames.has(expr.key)) {
            issues.push({
                path: `${p}.expression.key`,
                message: `Expression references unknown field "${expr.key}"`
            });
        }
        if (!SUPPORTED_OPERATORS.has(expr?.operator)) {
            issues.push({
                path: `${p}.expression.operator`,
                message: `Unsupported expression operator "${expr?.operator}"`
            });
        } else if ([
            "is",
            "nis"
        ].includes(expr.operator)) {
            const v = typeof expr.value === "string" ? expr.value.toLowerCase() : expr.value;
            if (![
                null,
                true,
                false,
                "null",
                "true",
                "false"
            ].includes(v)) {
                issues.push({
                    path: `${p}.expression.value`,
                    message: `"${expr.operator}" comparison value must be null, true or false`
                });
            }
        } else if ([
            "match",
            "nmatch"
        ].includes(expr.operator)) {
            try {
                new RegExp(String(expr.value));
            } catch  {
                issues.push({
                    path: `${p}.expression.value`,
                    message: `"${expr.operator}" value is not a valid regular expression: "${expr.value}"`
                });
            }
        }
    });
}
function collectConditionKeys(dump, out) {
    if (!Array.isArray(dump)) return;
    for (const item of dump){
        if (item?.expression?.key) out.add(item.expression.key);
        if (item?.condition) collectConditionKeys(item.condition, out);
    }
}
function isNonNegativeInt(v) {
    return typeof v === "number" && Number.isInteger(v) && v >= 0;
}
function validateConfig(config) {
    const issues = [];
    if (!config || typeof config !== "object" || Array.isArray(config)) {
        return [
            {
                path: "",
                message: "Config must be an object"
            }
        ];
    }
    if (!Array.isArray(config.steps) || !config.steps.length) {
        return [
            {
                path: "steps",
                message: "Config must have a non-empty steps array"
            }
        ];
    }
    const knownNames = new Set();
    for (const step of config.steps){
        for (const field of step?.fields ?? []){
            if (typeof field?.name === "string" && field.name) knownNames.add(field.name);
        }
    }
    const seenStepIds = new Set();
    const seenFieldNames = new Set();
    config.steps.forEach((step, si)=>{
        const sp = `steps[${si}]`;
        if (!step || typeof step !== "object") {
            issues.push({
                path: sp,
                message: "Step must be an object"
            });
            return;
        }
        if (typeof step.id !== "string" || !step.id) {
            issues.push({
                path: `${sp}.id`,
                message: "Step id must be a non-empty string"
            });
        } else if (seenStepIds.has(step.id)) {
            issues.push({
                path: `${sp}.id`,
                message: `Duplicate step id "${step.id}"`
            });
        } else {
            seenStepIds.add(step.id);
        }
        if (!Array.isArray(step.fields)) {
            issues.push({
                path: `${sp}.fields`,
                message: "Step fields must be an array"
            });
            return;
        }
        if (step.showIf !== undefined) {
            validateConditionDump(step.showIf, `${sp}.showIf`, knownNames, issues);
        }
        step.fields.forEach((field, fi)=>{
            const fp = `${sp}.fields[${fi}]`;
            if (!field || typeof field !== "object") {
                issues.push({
                    path: fp,
                    message: "Field must be an object"
                });
                return;
            }
            if (typeof field.name !== "string" || !field.name) {
                issues.push({
                    path: `${fp}.name`,
                    message: "Field name must be a non-empty string"
                });
                return;
            }
            if (seenFieldNames.has(field.name)) {
                issues.push({
                    path: `${fp}.name`,
                    message: `Duplicate field name "${field.name}" (names must be unique across the whole questionnaire)`
                });
            } else {
                seenFieldNames.add(field.name);
            }
            if (!FIELD_TYPES.has(field.type)) {
                issues.push({
                    path: `${fp}.type`,
                    message: `Unknown field type "${field.type}"`
                });
                return;
            }
            const isChoice = field.type === "choice" || field.type === "choices";
            if (isChoice) {
                if (!Array.isArray(field.options) || !field.options.length) {
                    issues.push({
                        path: `${fp}.options`,
                        message: `Field type "${field.type}" requires a non-empty options array`
                    });
                } else {
                    const seenValues = new Set();
                    field.options.forEach((o, oi)=>{
                        const op = `${fp}.options[${oi}]`;
                        if (!o || typeof o !== "object" || !isScalar(o.value)) {
                            issues.push({
                                path: op,
                                message: "Option must be an object with a scalar value"
                            });
                            return;
                        }
                        if (typeof o.label !== "string") {
                            issues.push({
                                path: `${op}.label`,
                                message: "Option label must be a string"
                            });
                        }
                        const key = `${typeof o.value}:${o.value}`;
                        if (seenValues.has(key)) {
                            issues.push({
                                path: `${op}.value`,
                                message: `Duplicate option value "${o.value}"`
                            });
                        }
                        seenValues.add(key);
                    });
                }
            } else if (field.options !== undefined) {
                issues.push({
                    path: `${fp}.options`,
                    message: `Options are only allowed on choice/choices fields (type is "${field.type}")`
                });
            }
            const rules = field.validate;
            if (rules !== undefined) {
                if (!rules || typeof rules !== "object" || Array.isArray(rules)) {
                    issues.push({
                        path: `${fp}.validate`,
                        message: "Validate must be an object"
                    });
                } else {
                    const applicable = RULES_BY_TYPE[field.type];
                    for (const key of Object.keys(rules)){
                        if (!applicable.has(key)) {
                            issues.push({
                                path: `${fp}.validate.${key}`,
                                message: `Rule "${key}" is not applicable to field type "${field.type}"`
                            });
                        }
                    }
                    for (const key of [
                        "minLength",
                        "maxLength",
                        "minItems",
                        "maxItems"
                    ]){
                        if (rules[key] !== undefined && !isNonNegativeInt(rules[key])) {
                            issues.push({
                                path: `${fp}.validate.${key}`,
                                message: `Rule "${key}" must be a non-negative integer`
                            });
                        }
                    }
                    if (rules.pattern !== undefined) {
                        try {
                            new RegExp(rules.pattern);
                        } catch  {
                            issues.push({
                                path: `${fp}.validate.pattern`,
                                message: `Invalid pattern "${rules.pattern}"`
                            });
                        }
                    }
                    if (rules.format !== undefined && ![
                        "email",
                        "url"
                    ].includes(rules.format)) {
                        issues.push({
                            path: `${fp}.validate.format`,
                            message: `Unknown format "${rules.format}"`
                        });
                    }
                    if (field.type === "number") {
                        for (const key of [
                            "minimum",
                            "maximum"
                        ]){
                            if (rules[key] !== undefined && typeof rules[key] !== "number") {
                                issues.push({
                                    path: `${fp}.validate.${key}`,
                                    message: `Rule "${key}" must be a number for number fields`
                                });
                            }
                        }
                    }
                    if (field.type === "date") {
                        for (const key of [
                            "minimum",
                            "maximum"
                        ]){
                            if (rules[key] !== undefined && Number.isNaN(toTime(rules[key]))) {
                                issues.push({
                                    path: `${fp}.validate.${key}`,
                                    message: `Rule "${key}" must be a parsable date string for date fields`
                                });
                            }
                        }
                    }
                    const pairs = [
                        [
                            "minLength",
                            "maxLength"
                        ],
                        [
                            "minItems",
                            "maxItems"
                        ],
                        [
                            "minimum",
                            "maximum"
                        ]
                    ];
                    for (const [lo, hi] of pairs){
                        const a = rules[lo];
                        const b = rules[hi];
                        if (a === undefined || b === undefined) continue;
                        const [na, nb] = field.type === "date" ? [
                            toTime(a),
                            toTime(b)
                        ] : [
                            Number(a),
                            Number(b)
                        ];
                        if (!Number.isNaN(na) && !Number.isNaN(nb) && na > nb) {
                            issues.push({
                                path: `${fp}.validate`,
                                message: `Rule "${lo}" (${a}) must not exceed "${hi}" (${b})`
                            });
                        }
                    }
                }
            }
            if (field.default !== undefined) {
                const defErrors = validateFieldValue({
                    ...field,
                    required: false
                }, field.default);
                for (const e of defErrors){
                    issues.push({
                        path: `${fp}.default`,
                        message: `Default value violates "${e.rule}": ${e.message}`
                    });
                }
            }
            if (field.showIf !== undefined) {
                validateConditionDump(field.showIf, `${fp}.showIf`, knownNames, issues);
            }
        });
    });
    const deps = new Map();
    for (const step of config.steps){
        const stepKeys = new Set();
        collectConditionKeys(step?.showIf, stepKeys);
        for (const field of step?.fields ?? []){
            if (typeof field?.name !== "string" || !field.name) continue;
            const keys = new Set(stepKeys);
            collectConditionKeys(field.showIf, keys);
            deps.set(field.name, new Set([
                ...keys
            ].filter((k)=>knownNames.has(k))));
        }
    }
    const color = new Map();
    const reportedCycles = new Set();
    const visit = (name, stack)=>{
        color.set(name, 1);
        stack.push(name);
        for (const dep of deps.get(name) ?? []){
            const c = color.get(dep) ?? 0;
            if (c === 0) {
                visit(dep, stack);
            } else if (c === 1) {
                const cycle = [
                    ...stack.slice(stack.indexOf(dep)),
                    dep
                ];
                const key = [
                    ...cycle
                ].sort().join(",");
                if (!reportedCycles.has(key)) {
                    reportedCycles.add(key);
                    issues.push({
                        path: "steps",
                        message: `Circular showIf dependency: ${cycle.join(" → ")}`
                    });
                }
            }
        }
        stack.pop();
        color.set(name, 2);
    };
    for (const name of deps.keys()){
        if ((color.get(name) ?? 0) === 0) visit(name, []);
    }
    return issues;
}
function createQuestionnaire(config, options = {}) {
    if (options.assertValidConfig !== false) {
        const issues = validateConfig(config);
        if (issues.length) throw new QuestionnaireConfigError(issues);
    }
    const _config = structuredClone(config);
    const _blank = (...sources)=>Object.assign(Object.create(null), ...sources);
    const _fields = new Map();
    const _defaults = _blank();
    for (const step of _config.steps){
        for (const field of step.fields){
            _fields.set(field.name, {
                field,
                stepId: step.id
            });
            if (field.default !== undefined) _defaults[field.name] = field.default;
        }
    }
    const _pickKnown = (values)=>{
        const out = _blank();
        for (const [k, v] of Object.entries(values ?? {})){
            if (_fields.has(k)) out[k] = v;
        }
        return out;
    };
    const _initial = _blank(_defaults, _pickKnown(options.initialValues));
    let _values = _blank(_initial);
    let _touched = new Set();
    const _assertKnown = (name)=>{
        if (!_fields.has(name)) {
            throw new Error(`Unknown field name "${name}"`);
        }
    };
    const _compute = ()=>{
        const visibility = resolveVisibility(_config, _values);
        const answers = extractAnswers(_config, _values, visibility);
        const fields = _blank();
        const steps = [];
        const errors = [];
        for (const step of _config.steps){
            const stepVisible = visibility.steps[step.id];
            const fieldStates = [];
            let stepValid = true;
            let stepComplete = true;
            for (const field of step.fields){
                const value = _values[field.name];
                const visible = visibility.fields[field.name];
                const fieldErrors = visible ? validateFieldValue(field, value) : [];
                const state = {
                    config: field,
                    stepId: step.id,
                    value,
                    touched: _touched.has(field.name),
                    visible,
                    filled: isFilled(normalizeValue(field, value)),
                    errors: fieldErrors,
                    valid: !fieldErrors.length
                };
                fields[field.name] = state;
                fieldStates.push(state);
                if (visible) {
                    if (fieldErrors.length) stepValid = false;
                    if (field.required && !state.filled) stepComplete = false;
                    errors.push(...fieldErrors);
                }
            }
            steps.push({
                config: step,
                visible: stepVisible,
                fields: fieldStates,
                valid: stepValid,
                complete: stepValid && stepComplete
            });
        }
        if (options.validate) {
            const res = options.validate(answers);
            if (typeof res === "string") {
                errors.push({
                    field: null,
                    rule: "custom",
                    message: res
                });
            } else if (Array.isArray(res)) {
                errors.push(...res.map((m)=>({
                        field: null,
                        rule: "custom",
                        message: m
                    })));
            }
        }
        const valid = !errors.length;
        return {
            config: _config,
            steps,
            fields,
            values: _blank(_values),
            answers,
            errors,
            valid,
            complete: valid && steps.every((s)=>s.complete)
        };
    };
    let _state = _compute();
    const _subscribers = new Set();
    const _publish = ()=>{
        _state = _compute();
        for (const cb of _subscribers)cb(_state);
    };
    return {
        get config () {
            return _config;
        },
        get: ()=>_state,
        subscribe (cb) {
            _subscribers.add(cb);
            cb(_state);
            return ()=>{
                _subscribers.delete(cb);
            };
        },
        setValue (name, value) {
            _assertKnown(name);
            _values[name] = value;
            _publish();
        },
        setValues (values) {
            for (const name of Object.keys(values))_assertKnown(name);
            Object.assign(_values, values);
            _publish();
        },
        markTouched (name, touched = true) {
            _assertKnown(name);
            if (touched) _touched.add(name);
            else _touched.delete(name);
            _publish();
        },
        touchAll () {
            _touched = new Set(_fields.keys());
            _publish();
        },
        dump () {
            return _blank(_state.answers);
        },
        hydrate (values) {
            _values = _blank(_defaults, _pickKnown(values));
            _touched = new Set();
            _publish();
        },
        reset () {
            _values = _blank(_initial);
            _touched = new Set();
            _publish();
        },
        getField (name) {
            return _state.fields[name];
        }
    };
}
export { evaluateCondition as evaluateCondition, evaluateExpression as evaluateExpression, SUPPORTED_OPERATORS as SUPPORTED_OPERATORS };
export { extractAnswers as extractAnswers, FIELD_TYPES as FIELD_TYPES, isFilled as isFilled, normalizeValue as normalizeValue, QuestionnaireConfigError as QuestionnaireConfigError, resolveVisibility as resolveVisibility, validateAnswers as validateAnswers, validateConfig as validateConfig, validateFieldValue as validateFieldValue };
export { createQuestionnaire as createQuestionnaire };
const MAX_UPDATE_DEPTH = 1000;
const Scheduler = (()=>{
    const queues = {
        microtask: {
            map: new Map(),
            scheduled: false,
            arm: (cb)=>queueMicrotask(cb)
        },
        raf: {
            map: new Map(),
            scheduled: false,
            arm: (cb)=>requestAnimationFrame(cb)
        }
    };
    let flushing = false;
    let chainDepth = 0;
    function flush(kind) {
        const q = queues[kind];
        const entries = q.map;
        q.map = new Map();
        q.scheduled = false;
        flushing = true;
        try {
            entries.forEach((read, fn)=>fn(read()));
        } finally{
            flushing = false;
        }
    }
    function enqueue(fn, kind, read) {
        const q = queues[kind] ?? queues.microtask;
        const arming = !q.scheduled;
        if (arming) {
            if (flushing) {
                if (++chainDepth > 1000) {
                    chainDepth = 0;
                    throw new Error(`vanilla: maximum update depth exceeded (${1000}) — ` + `likely a feedback loop where an effect's set() retriggers ` + `itself (a writes b, b writes a, …). Check your reactTo/computed ` + `wiring, or make the loop converge so the equality guard can ` + `stop it.`);
                }
            } else {
                chainDepth = 0;
            }
        }
        q.map.set(fn, read);
        if (arming) {
            q.scheduled = true;
            q.arm(()=>flush(kind));
        }
    }
    return {
        enqueue
    };
})();
let computing = 0;
function withinCompute(calc) {
    computing++;
    try {
        return calc();
    } finally{
        computing--;
    }
}
function observable(value) {
    const subs = new Map();
    function notify() {
        subs.forEach((kind, fn)=>Scheduler.enqueue(fn, kind, ()=>value));
    }
    const self = {
        get: ()=>value,
        set (v) {
            if (computing > 0) {
                throw new Error("vanilla: cannot set() an observable from inside a computed's " + "calc — calc must be a pure derivation of its sources (no writes " + "/ side effects). Move the write into a reactTo(...) effect.");
            }
            if (v === value) return;
            value = v;
            notify();
        },
        update (fn) {
            self.set(fn(value));
        },
        subscribe (fn, { immediate = true, scheduler = "microtask" } = {}) {
            subs.set(fn, scheduler);
            if (immediate) fn(value);
            return ()=>{
                subs.delete(fn);
            };
        }
    };
    return self;
}
function reactTo(sources, fn, { immediate = true, scheduler = "microtask" } = {}) {
    const unsubs = sources.map((o)=>o.subscribe(fn, {
            immediate: false,
            scheduler
        }));
    if (immediate) fn();
    return ()=>unsubs.forEach((u)=>u());
}
function computed(sources, calc, { scheduler = "microtask" } = {}) {
    const out = observable(withinCompute(calc));
    reactTo(sources, ()=>out.set(withinCompute(calc)), {
        immediate: false,
        scheduler
    });
    return {
        get: out.get,
        subscribe: out.subscribe
    };
}
function fromTemplate(id) {
    const tpl = document.getElementById(id);
    if (!tpl) throw new Error(`Template not found: #${id}`);
    const first = tpl.content.firstElementChild;
    if (!first) throw new Error(`Template #${id} has no element content`);
    return first.cloneNode(true);
}
function refs(root) {
    const map = {};
    const self = root;
    if (self.matches?.("[data-ref]")) map[self.dataset.ref] = self;
    root.querySelectorAll("[data-ref]").forEach((el)=>{
        map[el.dataset.ref] = el;
    });
    return map;
}
const BIND_ALIAS = {
    text: "textContent",
    html: "innerHTML",
    class: "className"
};
function applyBindings(root, data) {
    const targets = [
        ...root.matches?.("[data-bind]") ? [
            root
        ] : [],
        ...root.querySelectorAll("[data-bind]")
    ];
    targets.forEach((el)=>{
        el.dataset.bind.split(";").forEach((rule)=>{
            const [kind, field] = rule.split(":").map((s)=>s.trim());
            if (!kind) return;
            const prop = BIND_ALIAS[kind] ?? kind;
            el[prop] = data[field];
        });
    });
}
function tracker() {
    const cleanups = [];
    return {
        track: (unsub)=>{
            cleanups.push(unsub);
            return unsub;
        },
        dispose: ()=>{
            cleanups.forEach((fn)=>fn());
            cleanups.length = 0;
        }
    };
}
function createView(mountFn) {
    const { track, dispose } = tracker();
    const api = mountFn(track) ?? {};
    return {
        ...api,
        destroy () {
            dispose();
            api.el?.remove();
        }
    };
}
function enhance(target, mountFn) {
    const el = typeof target === "string" ? document.querySelector(target) : target;
    if (!el) throw new Error(`enhance: no element matches ${JSON.stringify(target)}`);
    const { track, dispose } = tracker();
    const api = mountFn(el, track) ?? {};
    return {
        ...api,
        el,
        destroy () {
            dispose();
        }
    };
}
function delegate(root, handlers) {
    const seen = new Set();
    const collect = (scope)=>scope.querySelectorAll("[data-on]").forEach((el)=>el.dataset.on.split(";").forEach((r)=>seen.add(r.split(":")[0].trim())));
    collect(root);
    document.querySelectorAll("template").forEach((t)=>collect(t.content));
    const unsubs = [];
    seen.forEach((evt)=>{
        const listener = (e)=>{
            const el = e.target?.closest("[data-on]");
            if (!el || !root.contains(el)) return;
            el.dataset.on.split(";").forEach((rule)=>{
                const [type, action] = rule.split(":").map((s)=>s.trim());
                if (type === evt && handlers[action]) handlers[action](e, el);
            });
        };
        root.addEventListener(evt, listener);
        unsubs.push(()=>root.removeEventListener(evt, listener));
    });
    return ()=>unsubs.forEach((u)=>u());
}
function mount(track, slot, vf, props) {
    const view = typeof vf === "function" ? vf(props) : vf;
    track(view.destroy);
    if (view.el) slot.appendChild(view.el);
    return view;
}
function adoptTemplates(doc) {
    doc.querySelectorAll("template").forEach((t)=>{
        if (t.id && !document.getElementById(t.id)) {
            document.body.appendChild(document.importNode(t, true));
        }
    });
}
function adoptStyles(doc, src) {
    doc.querySelectorAll("style").forEach((s)=>{
        const clone = document.importNode(s, true);
        clone.dataset.vanillaSrc = src;
        document.head.appendChild(clone);
    });
}
function resolveAssetUrl(url, base = document.baseURI) {
    const u = new URL(url, base);
    u.username = "";
    u.password = "";
    return u.href;
}
const _templateLoads = new Map();
function loadTemplates(url) {
    const abs = resolveAssetUrl(url);
    let p = _templateLoads.get(abs);
    if (!p) {
        p = fetch(abs).then((r)=>r.text()).then((html)=>adoptTemplates(new DOMParser().parseFromString(html, "text/html")));
        _templateLoads.set(abs, p);
    }
    return p;
}
const _componentLoads = new Map();
function loadComponent(url) {
    const abs = resolveAssetUrl(url);
    let p = _componentLoads.get(abs);
    if (!p) {
        p = (async ()=>{
            const html = await fetch(abs).then((r)=>r.text());
            const doc = new DOMParser().parseFromString(html, "text/html");
            adoptTemplates(doc);
            adoptStyles(doc, abs);
            const script = doc.querySelector('script[type="module"]');
            if (!script) return {};
            const blobUrl = URL.createObjectURL(new Blob([
                script.textContent ?? ""
            ], {
                type: "text/javascript"
            }));
            try {
                return await import(blobUrl);
            } finally{
                URL.revokeObjectURL(blobUrl);
            }
        })();
        _componentLoads.set(abs, p);
    }
    return p;
}
export { MAX_UPDATE_DEPTH as MAX_UPDATE_DEPTH };
export { observable as observable };
export { reactTo as reactTo };
export { computed as computed };
export { fromTemplate as fromTemplate };
export { refs as refs };
export { applyBindings as applyBindings };
export { createView as createView };
export { enhance as enhance };
export { delegate as delegate };
export { mount as mount };
export { resolveAssetUrl as resolveAssetUrl };
export { loadTemplates as loadTemplates };
export { loadComponent as loadComponent };
