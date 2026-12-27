// Finds the message keys a source file uses, so a unit test can check each one is in
// messages/en-US.json. It reads translator bindings made with useTranslations or
// getTranslations, then the literal keys passed to them. A key it cannot read (a variable
// or a template literal) is a problem: keys must be literal so they can be checked.
// Translators are named t or tSomething; one called in a file that didn't create it
// (passed as a prop, say) is also a problem, because its namespace can't be known here.

const binding =
  /(?:const|let)\s+(\w+)\s*=\s*(?:await\s+)?(?:useTranslations|getTranslations)\(\s*(?:["']([^"']*)["']|\{[^}]*?namespace:\s*["']([^"']*)["'][^}]*\})?[^)]*\)/g;

function escape(name: string) {
  return name.replace(/[$]/g, "\\$&");
}

export function findMessageKeys(source: string): { keys: string[]; problems: string[] } {
  const keys: string[] = [];
  const problems: string[] = [];
  for (const [, name, namespace = "", objectNamespace = ""] of source.matchAll(binding)) {
    const prefix = namespace || objectNamespace;
    const call = new RegExp(`(?<![\\w.$])${escape(name!)}(?:\\.(?:rich|markup|raw|has))?\\(\\s*(?:(["'])([^"'\`]*)\\1|(\`[^\`]*\`|[^\\s)]+))`, "g");
    for (const [match, , key, other] of source.matchAll(call)) {
      if (other !== undefined) problems.push(match.replace(/\s+/g, ""));
      else keys.push(prefix ? `${prefix}.${key}` : key!);
    }
  }
  const bound = new Set([...source.matchAll(binding)].map(([, name]) => name));
  for (const [match, name] of source.matchAll(/(?<![\w.$])(t(?:[A-Z]\w*)?)(?:\.(?:rich|markup|raw|has))?\(/g)) {
    if (!bound.has(name)) problems.push(`${match.slice(0, -1)} is not created in this file`);
  }
  return { keys, problems };
}

export function hasMessage(messages: object, key: string): boolean {
  let node: unknown = messages;
  for (const part of key.split(".")) {
    if (typeof node !== "object" || node === null || !Object.hasOwn(node, part)) return false;
    node = (node as Record<string, unknown>)[part];
  }
  return typeof node === "string";
}
