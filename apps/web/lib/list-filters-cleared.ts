type Listener = () => void;

const listeners = new Set<Listener>();

/*
 * Tells the toolbar's search field that "Clear filters" was pressed. The URL alone can't: a word typed a
 * moment before is not in it yet, so clearing would leave the word in the field and then search for it.
 */
export function announceListFiltersCleared() {
  listeners.forEach((listener) => listener());
}

// Returns the unsubscribe, so it can be an effect's cleanup.
export function onListFiltersCleared(listener: Listener) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
