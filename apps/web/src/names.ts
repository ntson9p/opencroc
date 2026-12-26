/**
 * A name in the storage of the browser. Several sites can share that storage, for example all
 * that one GitHub account publishes. So ours all begin in the same way. This never changes, not
 * even if the product gets another name or folder, because people would lose their labs.
 */
export const ours = (name: string): string => `virtual-lab ${name}`;
