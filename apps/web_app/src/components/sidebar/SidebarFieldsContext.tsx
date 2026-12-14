import React from 'react';

/**
 * Lets the active editor render a panel (e.g. the editable document fields
 * form) inside the app sidebar without prop-drilling through every view.
 */
export const SidebarFieldsContext = React.createContext<(node: React.ReactNode) => void>(() => {});

/**
 * Registers `node` as the sidebar's fields panel for as long as the calling
 * component is mounted; clears it again on unmount.
 */
export function useSidebarFieldsPanel(node: React.ReactNode): void {
  const setPanel = React.useContext(SidebarFieldsContext);
  React.useEffect(() => {
    setPanel(node);
    return () => setPanel(null);
  }, [setPanel, node]);
}
