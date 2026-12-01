import { createContext, useContext, type ReactNode } from "react";

const IconInteractionContext = createContext<boolean | null>(null);

export function IconInteractionProvider({
  active,
  children,
}: {
  active: boolean;
  children: ReactNode;
}) {
  return (
    <IconInteractionContext.Provider value={active}>
      {children}
    </IconInteractionContext.Provider>
  );
}

export function useIconInteractionState() {
  return useContext(IconInteractionContext);
}
