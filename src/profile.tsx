import { type FormEvent, type ReactNode, useEffect, useState } from "react";
import { CITIES, CITY_CENTRE } from "../shared/cities.ts";
import type { Profile } from "../shared/types.ts";
import { api, type ProfileForm, type TokenInfo } from "./api.ts";

const DIETS = [
  ["veg", "Veg"],
  ["jain", "Jain"],
  ["eggetarian", "Veg and egg"],
  ["nonveg", "Everything"],
] as const;
const ALLERGENS = [
  ["peanut", "Peanut"],
  ["tree_nut", "Tree nut"],
  ["dairy", "Dairy"],
  ["gluten", "Gluten"],
  ["soy", "Soy"],
  ["egg", "Egg"],
  ["shellfish", "Shellfish"],
] as const;

export const emptyProfile: ProfileForm = {
  diet: "veg",
  allergens: [],
  budget: null,
  city: "Bengaluru",
  area: CITY_CENTRE,
  address_line: "",
};

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="labelled">
      <span>{label}</span>
      {children}
    </label>
  );
}

export function ProfileFields({ value, onChange }: { value: ProfileForm; onChange: (value: ProfileForm) => void }) {
  const set = (patch: Partial<ProfileForm>) => onChange({ ...value, ...patch });
  const known = ALLERGENS.map(([id]) => id as string);
  const others = value.allergens.filter((a) => !known.includes(a));
  return (
    <>
      <fieldset>
        <legend>I eat</legend>
        <div className="choices">
          {DIETS.map(([id, label]) => (
            <label key={id}>
              <input type="radio" name="diet" checked={value.diet === id} onChange={() => set({ diet: id })} />
              <span>{label}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset>
        <legend>I’m allergic to</legend>
        <div className="choices">
          {[...ALLERGENS, ...others.map((o) => [o, o.replaceAll("_", " ")] as const)].map(([id, label]) => (
            <label key={id}>
              <input
                type="checkbox"
                checked={value.allergens.includes(id)}
                onChange={(e) => set({ allergens: e.target.checked ? [...value.allergens, id] : value.allergens.filter((a) => a !== id) })}
              />
              <span>{label}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <div className="pair">
        <Field label="City">
          <select value={value.city} onChange={(e) => set({ city: e.target.value, area: CITY_CENTRE })}>
            {Object.keys(CITIES).map((city) => (
              <option key={city}>{city}</option>
            ))}
          </select>
        </Field>
        <Field label="Area">
          <select value={value.area} onChange={(e) => set({ area: e.target.value })}>
            {Object.keys(CITIES[value.city]!).map((area) => (
              <option key={area}>{area}</option>
            ))}
          </select>
        </Field>
      </div>
      <Field label="House and street">
        <input
          value={value.address_line}
          maxLength={120}
          autoComplete="street-address"
          onChange={(e) => set({ address_line: e.target.value })}
        />
      </Field>
      <Field label="Usual budget for an order, in rupees">
        <input
          type="number"
          inputMode="numeric"
          min={1}
          max={100000}
          value={value.budget ?? ""}
          onChange={(e) => set({ budget: e.target.value ? Number(e.target.value) : null })}
        />
      </Field>
    </>
  );
}

export function ProfileScreen({
  profile,
  email,
  onSaved,
}: {
  profile: Profile;
  email: string | null;
  onSaved: (profile: Profile) => void;
}) {
  const [form, setForm] = useState<ProfileForm>(profile);
  const [message, setMessage] = useState("");
  const save = async (e: FormEvent) => {
    e.preventDefault();
    try {
      onSaved((await api.saveProfile(form)).profile);
      setMessage("Saved. Every order is checked against this.");
    } catch (error) {
      setMessage((error as Error).message);
    }
  };
  return (
    <main className="page two">
      <form className="stack" onSubmit={(e) => void save(e)}>
        <h1>{email ? "Your profile" : "Guest profile"}</h1>
        <ProfileFields
          value={form}
          onChange={(value) => {
            setForm(value);
            setMessage("");
          }}
        />
        <button className="primary">Save</button>
        <p className="fine" role="status">
          {message}
        </p>
      </form>
      <Connect />
    </main>
  );
}

function Connect() {
  const [tokens, setTokens] = useState<TokenInfo[]>([]);
  const [label, setLabel] = useState("Claude");
  const [fresh, setFresh] = useState("");
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const load = () =>
    api.tokens().then(
      (r) => setTokens(r.tokens),
      (e: Error) => setError(e.message),
    );
  useEffect(() => void load(), []);

  const create = async (e: FormEvent) => {
    e.preventDefault();
    try {
      setFresh((await api.createToken(label)).token);
      setCopied(false);
      setError("");
      await load();
    } catch (err) {
      setError((err as Error).message);
    }
  };
  const url = `${location.origin}/mcp`;
  const command = `claude mcp add --transport http twiggy ${url} --header "Authorization: Bearer ${fresh}"`;
  return (
    <section className="stack">
      <h1>Order from Claude</h1>
      <p>
        Any assistant that speaks MCP can use Twiggy as you, with the same diet and allergy checks. The address:
        <code className="address">{url}</code>
      </p>
      <form className="inline" onSubmit={(e) => void create(e)}>
        <Field label="Name this connection">
          <input value={label} maxLength={40} required onChange={(e) => setLabel(e.target.value)} />
        </Field>
        <button className="secondary">Make a token</button>
      </form>
      {error && (
        <p className="note" role="alert">
          {error}
        </p>
      )}
      {fresh && (
        <div className="fresh">
          <p>Shown once. Paste this into a terminal to connect Claude Code, or use the token as a bearer header anywhere else.</p>
          <pre>{command}</pre>
          <button
            type="button"
            className="secondary"
            onClick={() => void navigator.clipboard.writeText(command).then(() => setCopied(true))}
          >
            {copied ? "Copied" : "Copy"}
          </button>
        </div>
      )}
      {tokens.length > 0 && (
        <ul className="tokens">
          {tokens.map((t) => (
            <li key={t.id}>
              <span>
                {t.label}, until {new Date(t.expires_at).toLocaleDateString("en-IN", { day: "numeric", month: "short" })}
              </span>
              <button type="button" className="quiet" onClick={() => void api.revokeToken(t.id).then(load)}>
                Revoke
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
