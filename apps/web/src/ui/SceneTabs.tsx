import { useTools, useWorkbench } from "../hooks.ts";
import { useTranslator } from "../i18n.ts";
import { Button } from "./controls.tsx";

export function SceneTabs() {
  const translator = useTranslator();
  const { workbench } = useTools();
  const { lab, scene } = useWorkbench();
  return (
    <nav className="scenes" aria-label={translator.text("scene.tabs")}>
      {lab.scenes.map(({ id, title }, index) => (
        <button
          key={id}
          type="button"
          className="tab"
          aria-current={id === scene.id}
          onClick={() => workbench.showScene(id)}
        >
          {title
            ? translator.local(title)
            : translator.text("scene.name", { number: String(index + 1) })}
        </button>
      ))}
      <Button
        icon="add"
        label="scene.add"
        onClick={() => workbench.run([{ command: "addScene", subject: scene.subject }])}
      />
      {lab.scenes.length > 1 && (
        <Button
          icon="delete"
          label="scene.remove"
          onClick={() => workbench.run([{ command: "removeScene", scene: scene.id }])}
        />
      )}
    </nav>
  );
}
