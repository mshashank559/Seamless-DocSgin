import React from 'react';
import { PlacedObject } from '../../../types/document';

const CSS_FONT_MAP: Record<string, string> = {
  Helvetica: 'Helvetica, Arial, sans-serif',
  'Times New Roman': "'Times New Roman', Times, serif",
  Courier: "'Courier New', Courier, monospace",
};

interface PlacedObjectViewProps {
  obj: PlacedObject;
  zoom: number;
  selected: boolean;
  editable: boolean;
  onPointerDown?: (e: React.PointerEvent, kind: 'move' | 'resize') => void;
  onSelect: (id: string) => void;
}

/** Renders a single placed object as an absolutely positioned overlay element (px = pt * zoom). */
export const PlacedObjectView: React.FC<PlacedObjectViewProps> = ({
  obj,
  zoom,
  selected,
  editable,
  onPointerDown,
  onSelect,
}) => {
  // DrawObject stores only a point list; anchor it at its bounding-box top-left.
  const isDraw = obj.type === 'draw';
  const anchorX = isDraw ? Math.min(...(obj as any).points.map((p: any) => p.x)) : obj.x;
  const anchorY = isDraw ? Math.min(...(obj as any).points.map((p: any) => p.y)) : obj.y;

  const handlers: React.HTMLAttributes<HTMLDivElement> = editable
    ? {
        onPointerDown: e => onPointerDown?.(e, 'move'),
        onClick: e => {
          e.stopPropagation();
          onSelect(obj.id);
        },
      }
    : {};

  let content: React.ReactNode = null;
  let extraStyle: React.CSSProperties = { left: anchorX * zoom, top: anchorY * zoom };

  switch (obj.type) {
    case 'text':
      extraStyle = {
        ...extraStyle,
        fontFamily: CSS_FONT_MAP[obj.fontFamily] || CSS_FONT_MAP.Helvetica,
        fontSize: obj.fontSize * zoom,
        fontWeight: obj.isBold ? 700 : 400,
        fontStyle: obj.isItalic ? 'italic' : 'normal',
        color: obj.color,
        lineHeight: 1.25,
        whiteSpace: 'pre-wrap',
      };
      content = obj.text;
      break;
    case 'image':
    case 'signature':
      extraStyle = { ...extraStyle, width: obj.width * zoom, height: obj.height * zoom };
      content = <img src={obj.dataUrl} alt={obj.type} draggable={false} className="w-full h-full select-none" />;
      break;
    case 'highlight':
      extraStyle = {
        ...extraStyle,
        width: obj.width * zoom,
        height: obj.height * zoom,
        backgroundColor: obj.color,
        opacity: 0.35,
      };
      break;
    case 'shape':
      if (obj.shape === 'rect') {
        extraStyle = {
          ...extraStyle,
          width: obj.width * zoom,
          height: obj.height * zoom,
          borderStyle: 'solid',
          borderWidth: Math.max(1, obj.strokeWidth * zoom),
          borderColor: obj.color,
        };
      } else {
        extraStyle = { ...extraStyle, width: 1, height: 1, overflow: 'visible' };
        content = (
          <svg width="1" height="1" style={{ position: 'absolute', top: 0, left: 0, overflow: 'visible' }}>
            <line
              x1={0}
              y1={0}
              x2={obj.width * zoom}
              y2={obj.height * zoom}
              stroke={obj.color}
              strokeWidth={Math.max(1, obj.strokeWidth * zoom)}
            />
          </svg>
        );
      }
      break;
    case 'draw':
      extraStyle = { ...extraStyle, width: 1, height: 1, overflow: 'visible' };
      content = (
        <svg width="1" height="1" style={{ position: 'absolute', top: 0, left: 0, overflow: 'visible' }}>
          <polyline
            points={obj.points.map(p => `${(p.x - anchorX) * zoom},${(p.y - anchorY) * zoom}`).join(' ')}
            fill="none"
            stroke={obj.color}
            strokeWidth={Math.max(1, obj.strokeWidth * zoom)}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
      break;
  }

  const canResize =
    selected && editable && (obj.type === 'image' || obj.type === 'signature' || obj.type === 'highlight' ||
      (obj.type === 'shape' && obj.shape === 'rect'));

  return (
    <div
      {...handlers}
      className={`absolute ${selected ? 'outline outline-2 outline-indigo-500' : ''} ${
        editable ? 'cursor-move' : 'pointer-events-none'
      }`}
      style={extraStyle}
      data-object-id={obj.id}
    >
      {content}
      {canResize && (
        <div
          onPointerDown={e => onPointerDown?.(e, 'resize')}
          className="absolute -bottom-1.5 -right-1.5 w-3 h-3 bg-white border-2 border-indigo-500 rounded-sm cursor-nwse-resize"
        />
      )}
    </div>
  );
};
