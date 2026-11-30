import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { renderToStaticMarkup } from "react-dom/server";
import { categories, patterns } from "./kit-catalog.js";
const markup = renderToStaticMarkup(
  <div className="kit-catalog">
    <p>This catalog is generated from the React components in src/web/ui by design/scripts/build-kit.tsx. Do not edit it by hand.</p>
    <p>
      Pawnpal's kit documents its React primitives. Its catalog structure
      borrows from Shopify's customer-account UI components, with no Shopify
      dependency.
    </p>
    {categories.map((category) => (
      <section
        className="kit-category"
        id={`cat-${category.id}`}
        key={category.id}
      >
        <h3>{category.title}</h3>
        <p>{category.description}</p>
        <div className="kit-cards">
          {category.components.map((component) => (
            <a href={`#comp-${component.id}`} key={component.id}>
              <strong>{component.name}</strong>
              <span>{component.summary}</span>
            </a>
          ))}
        </div>
        {category.components.map((component) => (
          <section
            className="kit-component"
            id={`comp-${component.id}`}
            key={component.id}
          >
            <h4>{component.name}</h4>
            <p>{component.summary}</p>
            <p>{component.description}</p>
            <div className="kit-props-scroll">
              <table className="kit-props">
                <thead>
                  <tr>
                    <th>Name</th>
                    <th>{component.id === "spacing" ? "Token" : "Type"}</th>
                    <th>{component.id === "spacing" ? "Value" : "Default"}</th>
                    <th>Description</th>
                  </tr>
                </thead>
                <tbody>
                  {component.props.map((row) => (
                    <tr key={row[0]}>
                      {row.map((cell, i) => (
                        <td key={i}>{i === 0 ? <span>{cell}</span> : cell}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="kit-examples">
              {component.examples.map((example, i) => (
                <figure
                  className="kit-example"
                  data-example={`${component.id}-${i + 1}`}
                  key={example.title}
                >
                  <figcaption>{example.title}</figcaption>
                  {example.element}
                </figure>
              ))}
            </div>
            <h5>Best practices</h5>
            <ul>
              {component.bestPractices.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
            <h5>Limitations</h5>
            <ul>
              {component.limitations.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </section>
        ))}
      </section>
    ))}
    <section className="kit-category" id="cat-patterns">
      <h3>Patterns (CSS only)</h3>
      <p>
        CSS classes, not React components. Screen patterns are rendered by the
        app; kit-only specimens are reference drawings in this file.
      </p>
      {(
        [
          ["app", "Screen patterns", "A screen renders each of these classes."],
          [
            "kit",
            "Kit-only specimens",
            "No screen renders these base classes today; the specimens below are kept for reference.",
          ],
        ] as const
      ).map(([source, title, note]) => (
        <div key={source} data-pattern-source={source}>
          <h4>{title}</h4>
          <p>{note}</p>
          <div className="kit-cards">
            {patterns
              .filter((pattern) => pattern[4] === source)
              .map(([name, description, css, href]) => (
                <a href={href} data-pattern-class={css} key={name}>
                  <strong>{name}</strong>
                  <span>
                    {description} <code>{css}</code>
                  </span>
                </a>
              ))}
          </div>
        </div>
      ))}
    </section>
  </div>,
);
const path = fileURLToPath(new URL("../kit.html", import.meta.url));
const html = readFileSync(path, "utf8");
const start = "<!-- kit:generated catalog -->";
const end = "<!-- /kit:generated catalog -->";
const begin = html.indexOf(start);
const finish = html.indexOf(end);
if (begin < 0 || finish < begin || begin !== html.lastIndexOf(start) || finish !== html.lastIndexOf(end))
  throw new Error("Expected exactly one start and end catalog marker, in order");
const next =
  html.slice(0, begin + start.length) +
  "\n" +
  markup +
  "\n" +
  html.slice(finish);
if (process.argv.includes("--check")) {
  if (next !== html) {
    console.error(
      "kit.html is out of date: run bun design/scripts/build-kit.tsx",
    );
    process.exitCode = 1;
  }
} else if (next !== html) writeFileSync(path, next);
