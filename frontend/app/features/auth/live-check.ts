import { useEffect, useRef, useState, type FocusEvent, type FormEvent } from "react";

type Values = Partial<Record<string, string>>;

// Returns what is wrong with a value, or nothing when it is fine. Some rules compare with the other fields.
export type Rule = (value: string, values: Values) => string | undefined;

// The answer to a submission that failed. An empty field message marks the field without words of its own.
export type Failure<K extends string> = {
  error?: string;
  fields?: Partial<Record<K, string>>;
};

export type FieldState = {
  status: "idle" | "valid" | "invalid";
  message?: string;
  // Whether the message is the server's answer rather than a rule of the form.
  answered: boolean;
};

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
// The server counts code points of the NFC form.
const length = (value: string) => [...value.normalize("NFC")].length;
const comparable = (value = "") => value.normalize("NFC").trim().toLowerCase();

export const checkEmail: Rule = (value) => {
  const email = value.trim();
  if (email === "") return "Enter your email.";
  if (email.length > 254) return "Use 254 characters or fewer.";
  return EMAIL.test(email) ? undefined : "This doesn't look like an email address.";
};

export const checkSignInPassword: Rule = (value) =>
  value === "" ? "Enter your password." : undefined;

export const checkDisplayName: Rule = (value) => {
  const name = value.trim();
  if (name === "") return "Enter your name.";
  if (length(name) > 30) return "Use 30 characters or fewer.";
  return /^[\p{L}\p{M} '’-]+$/u.test(name)
    ? undefined
    : "Use only letters, spaces, hyphens and apostrophes.";
};

export const checkUsername: Rule = (value) => {
  if (value === "") return "Choose a username.";
  if (!/^\w+$/.test(value)) return "Use only letters, numbers and underscores.";
  return value.length < 3 || value.length > 20 ? "Use 3 to 20 characters." : undefined;
};

export const PASSWORD_MIN = 15;
const PASSWORD_MAX = 128;

// What the server's password policy asks for, in the order a visitor usually meets it. Only the list of
// common passwords stays on the server.
export const PASSWORD_RULES = [
  {
    label: `${PASSWORD_MIN} characters`,
    missing: (value: string) => {
      const short = PASSWORD_MIN - length(value);
      return `${short} more character${short === 1 ? "" : "s"}`;
    },
    met: (value: string) => length(value) >= PASSWORD_MIN,
  },
  {
    label: "Upper and lower case",
    missing: (value: string) =>
      /\p{Lu}/u.test(value) ? "a lowercase letter" : /\p{Ll}/u.test(value) ? "an uppercase letter" : "upper and lower case letters",
    met: (value: string) => /\p{Lu}/u.test(value) && /\p{Ll}/u.test(value),
  },
  { label: "A number", missing: () => "a number", met: (value: string) => /\p{Nd}/u.test(value) },
  {
    label: "A symbol",
    missing: () => "a symbol",
    met: (value: string) => /[\p{P}\p{S}]/u.test(value),
  },
] as const;

export const checkNewPassword: Rule = (value, values) => {
  if (value === "") return "Choose a password.";
  if (length(value) > PASSWORD_MAX) return `Use ${PASSWORD_MAX} characters or fewer.`;
  if (/[\p{Cc}\p{Cs}]/u.test(value)) return "Remove the invisible control characters.";
  const missing = PASSWORD_RULES.filter((rule) => !rule.met(value)).map((rule) =>
    rule.missing(value),
  );
  if (missing.length > 0) {
    const last = missing.pop();
    return `Add ${missing.length ? `${missing.join(", ")} and ${last}` : last}.`;
  }
  const password = comparable(value);
  return ["displayName", "username", "email"].some((name) => comparable(values[name]) === password)
    ? "Don't use your name, username or email."
    : undefined;
};

type Options<K extends string> = {
  // Fields that show they are right.
  confirm: readonly NoInfer<K>[];
  // Whether changing any field clears every field of a failed submission, because they failed together.
  clearsTogether?: boolean;
  // Starting values when a step mounts with preserved input (e.g. returning to a password step).
  initial?: Partial<Record<NoInfer<K>, string>>;
};

// How long the visitor pauses before a field is judged, so nothing flickers while they type.
const SETTLE_MS = 450;

// Checks the fields as the visitor types. Each field is judged when the visitor pauses or leaves it. It is
// marked right as soon as it is, but wrong only once the visitor leaves it or tries to submit; from then on
// its message follows every pause.
export function useLiveCheck<K extends string>(
  rules: Record<K, Rule>,
  failure: Failure<K> | undefined,
  { confirm, clearsTogether = false, initial }: Options<K>,
) {
  const names = Object.keys(rules) as K[];
  const [values, setValues] = useState<Values>(() => ({ ...initial }));
  const [settled, setSettled] = useState<Values>(() => ({ ...initial }));
  const [left, setLeft] = useState<ReadonlySet<K>>(new Set());
  const [edited, setEdited] = useState<ReadonlySet<K>>(new Set());
  const [answered, setAnswered] = useState(failure);
  const timers = useRef(new Map<K, number>());

  useEffect(() => {
    const pending = timers.current;
    return () => pending.forEach((timer) => clearTimeout(timer));
  }, []);

  if (failure !== answered) {
    setAnswered(failure);
    setEdited(new Set());
  }

  const owns = (name: string): name is K => name in rules;
  const cleared = (name: K) => (clearsTogether ? edited.size > 0 : edited.has(name));

  function settle(name: K, value: string) {
    clearTimeout(timers.current.get(name));
    timers.current.delete(name);
    setSettled((previous) => ({ ...previous, [name]: value }));
  }

  function field(name: K): FieldState {
    const answer = failure?.fields?.[name];
    if (answer !== undefined && !cleared(name)) {
      return { status: "invalid", message: answer || undefined, answered: true };
    }
    const error = rules[name](settled[name] ?? "", settled);
    if (error && left.has(name)) return { status: "invalid", message: error, answered: false };
    if (!error && confirm.includes(name)) return { status: "valid", answered: false };
    return { status: "idle", answered: false };
  }

  return {
    field,
    value: (name: K) => values[name] ?? "",
    // A failure that belongs to no field, until the visitor changes something.
    error: edited.size > 0 ? undefined : failure?.error,
    form: {
      onChange(event: FormEvent<HTMLFormElement>) {
        if (!(event.target instanceof HTMLInputElement)) return;
        const { name, value } = event.target;
        if (!owns(name)) return;
        setValues((previous) => ({ ...previous, [name]: value }));
        if (value === "") {
          settle(name, value);
        } else {
          clearTimeout(timers.current.get(name));
          timers.current.set(name, window.setTimeout(() => settle(name, value), SETTLE_MS));
        }
        if (failure && !edited.has(name)) setEdited(new Set(edited).add(name));
      },
      onBlur(event: FocusEvent<HTMLFormElement>) {
        if (!(event.target instanceof HTMLInputElement)) return;
        const { name, value } = event.target;
        if (!owns(name)) return;
        settle(name, value);
        if (value !== "" && !left.has(name)) setLeft(new Set(left).add(name));
      },
      // Stops a submission that the server would refuse and points at the first field to fix.
      onSubmit(event: FormEvent<HTMLFormElement>) {
        const form = event.currentTarget;
        const data = new FormData(form);
        const current: Values = Object.fromEntries(
          names.map((name) => [name, String(data.get(name) ?? "")]),
        );
        const wrong = names.filter((name) => rules[name](current[name] ?? "", current));
        timers.current.forEach((timer) => clearTimeout(timer));
        timers.current.clear();
        setValues(current);
        setSettled(current);
        if (wrong.length === 0) return;
        event.preventDefault();
        setLeft(new Set(names));
        (form.elements.namedItem(wrong[0]) as HTMLInputElement | null)?.focus();
      },
    },
  };
}

const FIELD_PREFIXES = {
  "Display name": "displayName",
  Username: "username",
  Email: "email",
  Password: "password",
  "Choose a password": "password",
} as const;

type RegisterField = (typeof FIELD_PREFIXES)[keyof typeof FIELD_PREFIXES];

// The server joins its validation messages with commas, and each one starts with the field it is about.
export function registerFailure(detail: string): Failure<RegisterField> {
  const prefixes = Object.keys(FIELD_PREFIXES) as (keyof typeof FIELD_PREFIXES)[];
  const pieces = detail.split(new RegExp(`, (?=(?:${prefixes.join("|")}) )`));
  const fields: Partial<Record<RegisterField, string>> = {};
  for (const piece of pieces) {
    const prefix = prefixes.find((candidate) => piece.startsWith(`${candidate} `));
    if (!prefix) return { error: detail };
    fields[FIELD_PREFIXES[prefix]] ??= piece.endsWith(".") ? piece : `${piece}.`;
  }
  return { fields };
}
