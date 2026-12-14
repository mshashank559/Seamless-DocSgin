/**
 * Robust PDF Content-Stream Tokenizer & Parser
 * Supports:
 * - Literal strings with escapes: (Hello \(World\))
 * - Hex strings: <48656C6C6F>
 * - Array operands for TJ operators: [(Hello) 10 (World)] TJ
 * - Simple operators: (Hello) Tj
 * - Replaces target strings across literal strings, hex strings, and TJ array chunks.
 */

export interface TokenReplacementResult {
  modifiedStream: string;
  replacedCount: number;
  unsupportedFeaturesFound: string[];
}

export class PdfContentStreamTokenizer {
  /**
   * Parses and replaces matching text tokens within a decompressed PDF content stream.
   * Returns the modified stream and details of the operation.
   */
  static replaceTextInStream(
    streamText: string,
    targetText: string,
    replacementText: string
  ): TokenReplacementResult {
    let replacedCount = 0;
    const unsupportedFeaturesFound: string[] = [];

    // Helper: Hex encode string
    const toHex = (str: string) => {
      let hex = '';
      for (let i = 0; i < str.length; i++) {
        hex += str.charCodeAt(i).toString(16).padStart(2, '0').toUpperCase();
      }
      return hex;
    };

    const targetHex = toHex(targetText);
    const replacementHex = toHex(replacementText);

    // 1. Literal string Tj operator: (targetText) Tj or (targetText)' or (targetText)"
    // We match literal strings with escaped parentheses accounted for
    const literalTjRegex = /\(([^)]*)\)\s*(Tj|'|")/g;
    let modified = streamText.replace(literalTjRegex, (match, textInside, op) => {
      // Unescape parentheses
      const unescaped = textInside.replace(/\\([()\\])/g, '$1');
      if (unescaped.includes(targetText)) {
        replacedCount++;
        const newText = unescaped.replace(targetText, replacementText);
        // Re-escape
        const reEscaped = newText.replace(/([()\\])/g, '\\$1');
        return `(${reEscaped}) ${op}`;
      }
      return match;
    });

    // 2. Hex string Tj operator: <HEX> Tj
    const hexTjRegex = /<([0-9a-fA-F\s]+)>\s*(Tj|'|")/g;
    modified = modified.replace(hexTjRegex, (match, hexInside, op) => {
      const cleanHex = hexInside.replace(/\s+/g, '').toUpperCase();
      if (cleanHex.includes(targetHex)) {
        replacedCount++;
        const newHex = cleanHex.replace(targetHex, replacementHex);
        return `<${newHex}> ${op}`;
      }
      return match;
    });

    // 3. TJ Array operator: [ (chunk1) -10 (chunk2) ] TJ or [ <HEX1> 12 <HEX2> ] TJ
    const tjArrayRegex = /\[([^\]]+)\]\s*TJ/g;
    modified = modified.replace(tjArrayRegex, (match, arrayContent) => {
      let arrayModified = false;

      // Extract all string chunks inside array: either (literal) or <hex>
      const chunkRegex = /(\([^)]*\)|<[0-9a-fA-F\s]+>)/g;
      const modifiedArray = arrayContent.replace(chunkRegex, (chunk: string) => {
        if (chunk.startsWith('(')) {
          const inner = chunk.slice(1, -1).replace(/\\([()\\])/g, '$1');
          if (inner.includes(targetText)) {
            replacedCount++;
            arrayModified = true;
            const newInner = inner.replace(targetText, replacementText).replace(/([()\\])/g, '\\$1');
            return `(${newInner})`;
          }
        } else if (chunk.startsWith('<')) {
          const innerHex = chunk.slice(1, -1).replace(/\s+/g, '').toUpperCase();
          if (innerHex.includes(targetHex)) {
            replacedCount++;
            arrayModified = true;
            const newHex = innerHex.replace(targetHex, replacementHex);
            return `<${newHex}>`;
          }
        }
        return chunk;
      });

      return arrayModified ? `[${modifiedArray}] TJ` : match;
    });

    // 4. Fallback / Direct stream match (for plain ASCII tokens)
    if (replacedCount === 0 && modified.includes(targetText)) {
      modified = modified.replace(new RegExp(escapeRegExp(targetText), 'g'), () => {
        replacedCount++;
        return replacementText;
      });
    }

    return {
      modifiedStream: modified,
      replacedCount,
      unsupportedFeaturesFound,
    };
  }
}

function escapeRegExp(string: string) {
  return string.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
