/**
 * Documents bundled with the app (served from /prefilled/).
 * These are ready-made templates: clicking one in the sidebar opens it
 * straight in the editor with its editable fields panel.
 */
export interface PrefilledDoc {
  fileName: string;
  /** Public URL of the bundled file, relative to the app base. */
  path: string;
}

export const PREFILLED_DOCS: PrefilledDoc[] = [
  {
    fileName: 'Experience_Letter.docx',
    path: 'prefilled/Experience_Letter.docx',
  },
  {
    fileName: 'Seamless_Global_Editable_Offer_Letter_Template.docx',
    path: 'prefilled/Seamless_Global_Editable_Offer_Letter_Template.docx',
  },
  {
    fileName: 'Unpaid_Letter.docx',
    path: 'prefilled/Unpaid_Letter.docx',
  },
];
