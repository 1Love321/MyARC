import { getTranslations } from "next-intl/server";
import styles from "./import.module.css";

const STEPS = ["upload", "match", "preview", "result"] as const;

/** The wizard's step list, with the current step marked, and its heading: "Step 2 of 4: Match the columns". */
export async function Steps({ step }: { step: 1 | 2 | 3 | 4 }) {
  const t = await getTranslations("memberImport");
  const index = step - 1;
  const names = [t("steps.upload"), t("steps.match"), t("steps.preview"), t("steps.result")];
  return (
    <>
      <ol className={styles.steps} aria-label={t("stepsLabel")}>
        {STEPS.map((key, i) => (
          <li key={key} aria-current={i === index ? "step" : undefined}>
            {names[i]}
          </li>
        ))}
      </ol>
      <h2 className="ma-title-2">{t("step", { step: index + 1, name: names[index]! })}</h2>
    </>
  );
}
