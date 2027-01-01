'use client';

import { createContext, useContext } from 'react';

const NonceContext = createContext<string | undefined>(undefined);

interface NonceProviderProps {
  nonce: string | undefined;
  children: React.ReactNode;
}

// Hands the request's nonce to the client components that render an inline script.
export function NonceProvider({ nonce, children }: NonceProviderProps) {
  return <NonceContext.Provider value={nonce}>{children}</NonceContext.Provider>;
}

// The nonce an inline script needs for the browser to run it.
export function useNonce(): string | undefined {
  return useContext(NonceContext);
}
