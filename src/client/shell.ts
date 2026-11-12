export const SHELL_ROOT_ID = 'app';

const TITLE_TEXT = 'AI Against Humanity';

/**
 * Replaces the children of the Shell_Root with a single heading.
 * Checks for the root before touching the document, so a missing root adds no elements.
 */
export function mountShell(doc: Document): HTMLElement {
  const root = doc.getElementById(SHELL_ROOT_ID);
  if (root === null) {
    throw new Error(`Shell root element #${SHELL_ROOT_ID} not found`);
  }

  const heading = doc.createElement('h1');
  heading.textContent = TITLE_TEXT;
  root.replaceChildren(heading);
  return root;
}
