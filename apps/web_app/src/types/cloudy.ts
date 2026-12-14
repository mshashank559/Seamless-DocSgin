export interface CloudyFolder {
  id: string;
  name: string;
  author: string;
  itemCount: number;
}

export interface CloudyFile {
  id: string;
  name: string;
  type: 'pdf' | 'docx';
  author: string;
  date: string;
  size: string;
  previewSnippet: string;
  badgeColor?: string;
  tags?: string[];
  bytes?: Uint8Array;
  isDraft?: boolean;
  status?: 'published' | 'draft' | 'archived';
  lastModified?: string;
}

export interface QuickAccessItem {
  id: string;
  label: string;
  icon?: string;
}
