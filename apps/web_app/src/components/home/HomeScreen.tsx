import React, { useEffect, useMemo, useState } from 'react';
import { LoadedDocument } from '../../types/document';
import { RecentDocumentRecord } from '../../services/historyService';
import {
  SentDocType,
  SentDocTypeMeta,
  SentDocumentRecord,
  SentStatus,
} from '../../services/sentDocsService';
import {
  AuditEventRow,
  DocumentTrackingRow,
  fetchDocumentsAll,
} from '../../services/cloudDocsService';
import { HomeView } from '../sidebar/AppSidebar';
import { UserRole } from '../../services/authService';
import { DocumentsDashboard } from './DocumentsDashboard';
import { NewDocumentWizard } from './NewDocumentWizard';
import { ReportsPanel } from './ReportsPanel';

export interface HomeScreenProps {
  /** Which home panel is open: Dashboard, New Document or Reports. */
  view: HomeView;
  staged: LoadedDocument | null;
  stagedPageCount: number;
  isLoading: boolean;
  /** Documents uploaded by the user (shown as History on the Dashboard). */
  recentDocs: RecentDocumentRecord[];
  /** DocSign-style drafts created from the New Document wizard. */
  sentDocs: SentDocumentRecord[];
  /** Draft currently going through the wizard, if any. */
  wizardDraftId: string | null;
  /** Signed-in role (staff accounts cannot delete or report). */
  role: UserRole;
  errorMessage: string | null;
  onNavigate: (view: HomeView) => void;
  onOpenInEditor: () => void;
  onOpenRecent: (record: RecentDocumentRecord) => void;
  onRenameRecent: (docId: string, newName: string) => void;
  onRemoveRecent: (docId: string) => void;
  onDismissError: () => void;
  onCreateDraft: (
    type: SentDocTypeMeta,
    client: { name: string; email: string; company: string },
  ) => void;
  onOpenSent: (record: SentDocumentRecord) => void;
  onDownloadSent: (record: SentDocumentRecord) => void;
  onCopyViewLink: (record: SentDocumentRecord) => Promise<string | null>;
  onDeleteSent: (id: string) => void;
  /** Live cloud tracking data for one document (row + audit events). */
  onFetchTracking: (id: string) => Promise<{ doc: DocumentTrackingRow; events: AuditEventRow[] } | null>;
  /** Downloads the signed-copy PDF generated at signing time. */
  onDownloadSignedPdf: (record: SentDocumentRecord) => void;
  onDoneWizard: () => void;
}

export const HomeScreen: React.FC<HomeScreenProps> = props => {
  const {
    view,
    staged,
    stagedPageCount,
    isLoading,
    recentDocs,
    sentDocs,
    wizardDraftId,
    role,
    errorMessage,
    onOpenInEditor,
    onOpenRecent,
    onRenameRecent,
    onRemoveRecent,
    onDismissError,
    onCreateDraft,
    onOpenSent,
    onDownloadSent,
    onCopyViewLink,
    onDeleteSent,
    onFetchTracking,
    onDownloadSignedPdf,
    onDoneWizard,
  } = props;

  if (view === 'reports') {
    return <ReportsPanel reportEmail="hr@seamless-global.com" />;
  }

  if (view === 'dashboard') {
    return (
      <DashboardWithCloudStatus
        {...props}
        onNewDocument={() => props.onNavigate?.('new')}
      />
    );
  }

  return (
    <NewDocumentWizard
      wizardDraftId={wizardDraftId}
      sentDocs={sentDocs}
      staged={staged}
      stagedPageCount={stagedPageCount}
      isLoading={isLoading}
      errorMessage={errorMessage}
      onDismissError={onDismissError}
      onCreateDraft={onCreateDraft}
      onOpenSent={onOpenSent}
      onDownloadSent={onDownloadSent}
      onDoneWizard={onDoneWizard}
      onGoDashboard={() => props.onNavigate?.('dashboard')}
      onOpenInEditor={onOpenInEditor}
    />
  );
};

/**
 * Dashboard rows live in local storage, but the client's actions (view/sign)
 * happen in the cloud. This wrapper pulls the latest cloud status once per
 * dashboard visit and overlays it on the local rows, so the Signed PDF button
 * and live statuses appear without any manual refresh.
 */
const DashboardWithCloudStatus: React.FC<HomeScreenProps & { onNewDocument: () => void }> = props => {
  const { sentDocs, view } = props;
  const [cloudStatus, setCloudStatus] = useState<
    Record<string, { status: SentStatus; viewCount: number }>
  >({});

  useEffect(() => {
    if (view !== 'dashboard') return;
    let alive = true;
    fetchDocumentsAll()
      .then(rows => {
        if (!alive) return;
        const map: Record<string, { status: SentStatus; viewCount: number }> = {};
        rows.forEach(r => {
          map[r.id] = {
            status: (r.status as SentStatus) ?? 'draft',
            viewCount: r.view_count ?? 0,
          };
        });
        setCloudStatus(map);
      })
      .catch(() => {
        // Cloud unavailable — local statuses remain as-is.
      });
    return () => {
      alive = false;
    };
  }, [view]);

  const mergedSentDocs = useMemo(
    () =>
      sentDocs.map(d =>
        cloudStatus[d.id]
          ? {
              ...d,
              status: cloudStatus[d.id].status !== 'draft' ? cloudStatus[d.id].status : d.status,
              viewCount: Math.max(d.viewCount ?? 0, cloudStatus[d.id].viewCount),
            }
          : d,
      ),
    [sentDocs, cloudStatus],
  );

  if (view !== 'dashboard') return null;

  return (
    <DocumentsDashboard
      sentDocs={mergedSentDocs}
      recentDocs={props.recentDocs}
      isLoading={props.isLoading}
      errorMessage={props.errorMessage}
      onDismissError={props.onDismissError}
      canDelete={props.role === 'admin'}
      onNewDocument={props.onNewDocument}
      onOpenSent={props.onOpenSent}
      onDownloadSent={props.onDownloadSent}
      onCopyViewLink={props.onCopyViewLink}
      onDeleteSent={props.onDeleteSent}
      onFetchTracking={props.onFetchTracking}
      onDownloadSignedPdf={props.onDownloadSignedPdf}
      onOpenRecent={props.onOpenRecent}
      onRenameRecent={props.onRenameRecent}
      onRemoveRecent={props.onRemoveRecent}
    />
  );
};

export type { SentDocType };
