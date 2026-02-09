// code.js — Unified Pixso/Figma plugin: DSL encoder + decoder with UI
// Combines encoding (code.js) and decoding (code_ref.js) functionality

const host = (typeof pixso !== 'undefined') ? pixso
           : (typeof figma !== 'undefined') ? figma
           : null;
if (!host) {
  throw new Error('No host API found (pixso or figma).');
}

// ============================================================================
// SHARED HELPERS
// ============================================================================

function safeNum(v) {
  return typeof v === 'number' ? v : 0;
}

function colorToHex(paint) {
  const c = paint.color || paint;
  const r = Math.round((c.r !== undefined ? c.r : paint.r) * 255);
  const g = Math.round((c.g !== undefined ? c.g : paint.g) * 255);
  const b = Math.round((c.b !== undefined ? c.b : paint.b) * 255);
  let hex = '#' + ((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1).toUpperCase();
  if (paint.a !== undefined && paint.a < 1) {
    const alpha = Math.round(paint.a * 100) / 100;
    return `${hex}@${alpha}`;
  }
  return hex;
}

// Get default name for node type
function getDefaultNodeName(node) {
  if (node.type === 'FRAME') {
    if (node.layoutMode === 'HORIZONTAL' || node.layoutMode === 'VERTICAL') {
      return 'autolayout';
    }
    return 'frame';
  }
  if (node.type === 'GROUP') return 'group';
  if (node.type === 'TEXT') return 'text';
  if (node.type === 'RECTANGLE') return 'rectangle';
  if (node.type === 'ELLIPSE') return 'ellipse';
  if (node.type === 'VECTOR') return 'vector';
  if (node.type === 'POLYGON') return 'polygon';
  if (node.type === 'STAR') return 'star';
  if (node.type === 'BOOLEAN_OPERATION') return 'boolean';
  return 'node';
}

// Extract DSL tokens from name and return clean name
function extractDSLFromName(name) {
  if (!name || typeof name !== 'string') return { dsl: null, cleanName: name || '' };
  
  // Split by : to get tokens
  const parts = name.split(':').map(s => s.trim()).filter(Boolean);
  if (parts.length === 0) return { dsl: null, cleanName: name };
  
  // Check if first part is a type prefix (FRAME, GROUP, TEXT, etc.)
  const typePrefixes = ['FRAME', 'GROUP', 'TEXT', 'RECTANGLE', 'ELLIPSE', 'VECTOR', 'POLYGON', 'STAR', 'BOOLEAN_OPERATION'];
  const firstPart = parts[0].toUpperCase();
  
  let dslStart = 0;
  if (typePrefixes.includes(firstPart)) {
    dslStart = 1;
  }
  
  // If all parts look like DSL tokens, return empty clean name
  const dslTokens = parts.slice(dslStart);
  const hasNonDSL = parts.some(p => {
    const low = p.toLowerCase();
    // Check if it looks like a regular name (not a token)
    return !low.match(/^(frame|group|text|rectangle|ellipse|vector|polygon|star|boolean_operation|auto_[hv]|wrap|\d+|hug[wh]|fill[wh]|fixed[wh]=\d+|bg[-_=]?[tf]|fill=|bg=|stroke=|r=\d|op=|blend=|fx=|ds=|is=|vis=|lock=|clip|al=|x=|y=|w=|h=|rot=|con[hv]?=|ch_(align|grow)=|min[wh]=|max[wh]=|abs|pos=|ft=|fw=|fs=|lh=|ls=|ta=|va=|txt=|color=|decor=|case=|ps=|pi=|vsp=|gap[vy]=|rowgap=|csp=|cx|cy|center[xy])$/);
  });
  
  if (!hasNonDSL && dslTokens.length > 0) {
    // Entire name is DSL, return default
    return { dsl: name, cleanName: '' };
  }
  
  // Try to find where DSL starts (look for common token patterns)
  let dslIndex = -1;
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i].toLowerCase();
    if (part.startsWith('auto_') || part === 'wrap' || /^(hug[wh]|fill[wh]|fixed[wh]=|bg=|fill=|stroke=|r=|op=|al=)/.test(part)) {
      dslIndex = i;
      break;
    }
  }
  
  if (dslIndex >= 0) {
    const cleanParts = parts.slice(0, dslIndex);
    const dslParts = parts.slice(dslIndex);
    return { dsl: dslParts.join(':'), cleanName: cleanParts.join(':') || '' };
  }
  
  return { dsl: null, cleanName: name };
}

// ============================================================================
// ENCODER (exportNodeToDSL and related functions)
// ============================================================================

function buildAlignmentTokenAuto(node) {
  let primary = node.primaryAxisAlignItems || 'CENTER';
  let counter = node.counterAxisAlignItems || 'CENTER';
  if (primary === 'SPACE_BETWEEN') {
    return null;
  }
  const vert = (counter === 'MIN' ? 'T' : (counter === 'MAX' ? 'B' : 'C'));
  const hor  = (primary === 'MIN' ? 'L' : (primary === 'MAX' ? 'R' : 'C'));
  return `al=${vert}${hor}`;
}

function buildWidthTokenAuto(node) {
  if (node.layoutMode === 'HORIZONTAL') {
    if (node.primaryAxisSizingMode === 'AUTO') return 'hugw';
    if (typeof node.width === 'number') return `fixedw=${Math.round(node.width)}`;
    return 'hugw';
  } else if (node.layoutMode === 'VERTICAL') {
    if (node.counterAxisSizingMode === 'AUTO') return 'hugw';
    if (typeof node.width === 'number') return `fixedw=${Math.round(node.width)}`;
    return 'hugw';
  }
  if (typeof node.width === 'number') return `fixedw=${Math.round(node.width)}`;
  return 'hugw';
}

function buildHeightTokenAuto(node) {
  if (node.layoutMode === 'HORIZONTAL') {
    if (node.counterAxisSizingMode === 'AUTO') return 'hugh';
    if (typeof node.height === 'number') return `fixedh=${Math.round(node.height)}`;
    return 'hugh';
  } else if (node.layoutMode === 'VERTICAL') {
    if (node.primaryAxisSizingMode === 'AUTO') return 'hugh';
    if (typeof node.height === 'number') return `fixedh=${Math.round(node.height)}`;
    return 'hugh';
  }
  if (typeof node.height === 'number') return `fixedh=${Math.round(node.height)}`;
  return 'hugh';
}

function buildPaddingToken(node) {
  const t = safeNum(node.paddingTop);
  const r = safeNum(node.paddingRight);
  const b = safeNum(node.paddingBottom);
  const l = safeNum(node.paddingLeft);
  if (t === 0 && r === 0 && b === 0 && l === 0) return null;
  if (t === b && r === l) {
    if (t === r) {
      return `${t}_${t}`;
    }
    return `${t}_${r}`;
  }
  return `${t}_${r}_${b}_${l}`;
}

function buildFillToken(node) {
  if (!('fills' in node)) return null;
  const fills = node.fills;
  if (!Array.isArray(fills) || fills.length === 0) return null;
  for (const f of fills) {
    if (f && f.type === 'SOLID' && f.visible !== false) {
      if (f.color && f.opacity === 0) {
        return 'bg=none';
      }
      const hex = colorToHex(f);
      return `fill=${hex}`;
    }
  }
  return null;
}

function buildStrokeToken(node) {
  if (!('strokes' in node) || !('strokeWeight' in node)) return null;
  const strokes = node.strokes;
  if (!Array.isArray(strokes) || strokes.length === 0) {
    return null;
  }
  const strokePaint = strokes[0];
  let weight = Math.round(node.strokeWeight || 1);
  let hex = '';
  if (strokePaint && strokePaint.type === 'SOLID') {
    hex = colorToHex(strokePaint);
  }
  let align = '';
  if ('strokeAlign' in node) {
    const a = node.strokeAlign;
    align = (a === 'INSIDE' ? 'inside' : (a === 'OUTSIDE' ? 'outside' : 'center'));
  }
  let token = `stroke=${weight}`;
  if (hex) token += `,${hex}`;
  if (align) token += `,${align}`;
  return token;
}

function buildOpacityToken(node) {
  if ('opacity' in node && typeof node.opacity === 'number' && node.opacity !== 1) {
    const op = Math.round(node.opacity * 100) / 100;
    return `op=${op}`;
  }
  return null;
}

function buildBlendToken(node) {
  if ('blendMode' in node && node.blendMode && node.blendMode !== 'NORMAL') {
    return `blend=${node.blendMode}`;
  }
  return null;
}

function buildRadiusToken(node) {
  if ('cornerRadius' in node && typeof node.cornerRadius === 'number') {
    return `r=${Math.round(node.cornerRadius)}`;
  }
  const tl = (node.topLeftRadius !== undefined) ? node.topLeftRadius : null;
  const tr = (node.topRightRadius !== undefined) ? node.topRightRadius : null;
  const br = (node.bottomRightRadius !== undefined) ? node.bottomRightRadius : null;
  const bl = (node.bottomLeftRadius !== undefined) ? node.bottomLeftRadius : null;
  if (tl != null || tr != null || br != null || bl != null) {
    const t = (tl != null ? Math.round(tl) : 0);
    const r = (tr != null ? Math.round(tr) : 0);
    const b = (br != null ? Math.round(br) : 0);
    const l = (bl != null ? Math.round(bl) : 0);
    if (t === r && r === b && b === l) {
      return `r=${t}`;
    }
    return `r=${t},${r},${b},${l}`;
  }
  return null;
}

function buildEffectsTokens(node) {
  if (!('effects' in node)) return [];
  const tokens = [];
  const fxParts = [];
  for (const eff of node.effects) {
    if (!eff.visible) continue;
    switch (eff.type) {
      case 'DROP_SHADOW': {
        const dx = Math.round(eff.offset.x);
        const dy = Math.round(eff.offset.y);
        const blur = Math.round(eff.radius);
        const spread = ('spread' in eff) ? Math.round(eff.spread) : 0;
        const color = colorToHex(eff.color);
        tokens.push(`ds=${dx},${dy},${blur},${spread},${color}`);
        break;
      }
      case 'INNER_SHADOW': {
        const dx = Math.round(eff.offset.x);
        const dy = Math.round(eff.offset.y);
        const blur = Math.round(eff.radius);
        const spread = ('spread' in eff) ? Math.round(eff.spread) : 0;
        const color = colorToHex(eff.color);
        tokens.push(`is=${dx},${dy},${blur},${spread},${color}`);
        break;
      }
      case 'LAYER_BLUR': {
        const blur = Math.round(eff.radius);
        fxParts.push(`GB:${blur}`);
        break;
      }
      case 'BACKGROUND_BLUR': {
        const blur = Math.round(eff.radius);
        fxParts.push(`BB:${blur}`);
        break;
      }
      default:
        break;
    }
  }
  if (fxParts.length > 0) {
    tokens.push(`fx=${fxParts.join('+')}`);
  }
  return tokens;
}

function buildTextTokens(node) {
  if (node.type !== 'TEXT') return [];
  const tokens = [];
  try {
    const fn = node.fontName;
    if (fn && typeof fn === 'object' && fn.family) {
      tokens.push(`ft=${fn.family}`);
      if (fn.style) {
        const styleLower = fn.style.toLowerCase();
        let weight = 400;
        if (styleLower.includes('thin') || styleLower.includes('100')) weight = 100;
        else if (styleLower.includes('extra light') || styleLower.includes('ultra light') || styleLower.includes('200')) weight = 200;
        else if (styleLower.includes('light') || styleLower.includes('300')) weight = 300;
        else if (styleLower.includes('regular') || styleLower.includes('normal') || styleLower.includes('400')) weight = 400;
        else if (styleLower.includes('medium') || styleLower.includes('500')) weight = 500;
        else if (styleLower.includes('semi bold') || styleLower.includes('demi bold') || styleLower.includes('600')) weight = 600;
        else if (styleLower.includes('bold') || styleLower.includes('700')) weight = 700;
        else if (styleLower.includes('extra bold') || styleLower.includes('ultra bold') || styleLower.includes('800')) weight = 800;
        else if (styleLower.includes('black') || styleLower.includes('900')) weight = 900;
        const numMatch = fn.style.match(/\d+/);
        if (numMatch) weight = parseInt(numMatch[0]);
        if (weight !== 400) {
          tokens.push(`fw=${weight}`);
        }
      }
    }
  } catch (e) {}
  if (node.fontSize !== undefined) {
    tokens.push(`fs=${Math.round(node.fontSize)}`);
  }
  if (node.lineHeight !== undefined && typeof node.lineHeight === 'object') {
    if (node.lineHeight.unit === 'AUTO') {
      tokens.push('lh=AUTO');
    } else if (node.lineHeight.unit === 'PIXELS') {
      tokens.push(`lh=${Math.round(node.lineHeight.value)}PX`);
    } else if (node.lineHeight.unit === 'PERCENT') {
      tokens.push(`lh=${Math.round(node.lineHeight.value)}%`);
    }
  }
  if (node.letterSpacing !== undefined && typeof node.letterSpacing === 'object') {
    if (node.letterSpacing.unit === 'PIXELS') {
      tokens.push(`ls=${Math.round(node.letterSpacing.value)}PX`);
    } else if (node.letterSpacing.unit === 'PERCENT') {
      tokens.push(`ls=${Math.round(node.letterSpacing.value)}%`);
    }
  }
  if (node.textAlignHorizontal) {
    const ta = node.textAlignHorizontal;
    const map = { LEFT: 'L', CENTER: 'C', RIGHT: 'R', JUSTIFIED: 'J' };
    const c = map[ta] || 'L';
    tokens.push(`ta=${c}`);
  }
  if (node.textAlignVertical) {
    const va = node.textAlignVertical;
    const map = { TOP: 'T', CENTER: 'C', BOTTOM: 'B' };
    const c = map[va] || 'T';
    tokens.push(`va=${c}`);
  }
  if (node.fills && Array.isArray(node.fills) && node.fills.length > 0) {
    for (const f of node.fills) {
      if (f && f.type === 'SOLID' && f.visible !== false) {
        const hex = colorToHex(f);
        tokens.push(`color=${hex}`);
        break;
      }
    }
  }
  if (node.textCase) {
    const tc = node.textCase;
    const map = {
      ORIGINAL: 'ORIG',
      UPPER: 'UPPER',
      LOWER: 'LOWER',
      TITLE: 'TITLE',
      SMALL_CAPS: 'SMALL',
      SMALL_CAPS_FORCED: 'SMALL_FORCED'
    };
    const val = map[tc];
    if (val) {
      tokens.push(`case=${val}`);
    }
  }
  if (node.textDecoration) {
    const dec = node.textDecoration;
    if (dec === 'UNDERLINE') {
      tokens.push('decor=under');
    } else if (dec === 'STRIKETHROUGH') {
      tokens.push('decor=through');
    } else if (dec === 'NONE') {
      tokens.push('decor=none');
    }
  }
  if (node.paragraphSpacing !== undefined && node.paragraphSpacing !== 0) {
    tokens.push(`ps=${Math.round(node.paragraphSpacing)}`);
  }
  if (node.paragraphIndent !== undefined && node.paragraphIndent !== 0) {
    tokens.push(`pi=${Math.round(node.paragraphIndent)}`);
  }
  return tokens;
}

function buildConstraintsTokens(node) {
  const parent = node.parent;
  if (!parent || (parent.layoutMode === 'HORIZONTAL' || parent.layoutMode === 'VERTICAL')) {
    return [];
  }
  const hor = (node.constraints && node.constraints.horizontal) || 'MIN';
  const ver = (node.constraints && node.constraints.vertical) || 'MIN';
  if (hor === 'MIN' && ver === 'MIN') {
    return [];
  }
  const map2 = {
    'TL': { h: 'MIN',   v: 'MIN' },
    'TC': { h: 'CENTER',v: 'MIN' },
    'TR': { h: 'MAX',   v: 'MIN' },
    'CL': { h: 'MIN',   v: 'CENTER' },
    'CC': { h: 'CENTER',v: 'CENTER' },
    'CR': { h: 'MAX',   v: 'CENTER' },
    'BL': { h: 'MIN',   v: 'MAX' },
    'BC': { h: 'CENTER',v: 'MAX' },
    'BR': { h: 'MAX',   v: 'MAX' }
  };
  for (const key in map2) {
    if (map2[key].h === hor && map2[key].v === ver) {
      return [`con=${key}`];
    }
  }
  const parts = [];
  if (hor && hor !== 'MIN') {
    parts.push(`conh=${hor}`);
  }
  if (ver && ver !== 'MIN') {
    parts.push(`conv=${ver}`);
  }
  return parts;
}

function getNodeTypePrefix(node) {
  if (node.type === 'FRAME') return 'FRAME';
  if (node.type === 'GROUP') return 'GROUP';
  if (node.type === 'TEXT') return 'TEXT';
  if (node.type === 'RECTANGLE') return 'RECTANGLE';
  if (node.type === 'ELLIPSE') return 'ELLIPSE';
  if (node.type === 'VECTOR') return 'VECTOR';
  if (node.type === 'POLYGON') return 'POLYGON';
  if (node.type === 'STAR') return 'STAR';
  if (node.type === 'BOOLEAN_OPERATION') return 'BOOLEAN_OPERATION';
  return null;
}

function buildChildLayoutTokens(node) {
  const tokens = [];
  const parent = node.parent;
  const isInAutoLayout = parent && (parent.layoutMode === 'HORIZONTAL' || parent.layoutMode === 'VERTICAL');
  
  if (!isInAutoLayout) return tokens;
  
  if ('layoutAlign' in node) {
    const align = node.layoutAlign;
    if (align && align !== 'AUTO') {
      tokens.push(`ch_align=${align}`);
    }
  }
  
  if ('layoutGrow' in node && typeof node.layoutGrow === 'number') {
    tokens.push(`ch_grow=${node.layoutGrow}`);
  }
  
  if ('layoutSizingHorizontal' in node) {
    const sizingH = node.layoutSizingHorizontal;
    if (sizingH === 'HUG') {
      tokens.push('hugw');
    } else if (sizingH === 'FILL') {
      tokens.push('fillw');
    } else if (sizingH === 'FIXED' && typeof node.width === 'number') {
      tokens.push(`fixedw=${Math.round(node.width)}`);
    }
  }
  
  if ('layoutSizingVertical' in node) {
    const sizingV = node.layoutSizingVertical;
    if (sizingV === 'HUG') {
      tokens.push('hugh');
    } else if (sizingV === 'FILL') {
      tokens.push('fillh');
    } else if (sizingV === 'FIXED' && typeof node.height === 'number') {
      tokens.push(`fixedh=${Math.round(node.height)}`);
    }
  }
  
  if ('minWidth' in node && typeof node.minWidth === 'number') {
    tokens.push(`minw=${Math.round(node.minWidth)}`);
  }
  if ('maxWidth' in node && typeof node.maxWidth === 'number') {
    tokens.push(`maxw=${Math.round(node.maxWidth)}`);
  }
  if ('minHeight' in node && typeof node.minHeight === 'number') {
    tokens.push(`minh=${Math.round(node.minHeight)}`);
  }
  if ('maxHeight' in node && typeof node.maxHeight === 'number') {
    tokens.push(`maxh=${Math.round(node.maxHeight)}`);
  }
  
  if ('layoutPositioning' in node) {
    if (node.layoutPositioning === 'ABSOLUTE') {
      tokens.push('abs');
      if (typeof node.x === 'number') tokens.push(`x=${Math.round(node.x)}`);
      if (typeof node.y === 'number') tokens.push(`y=${Math.round(node.y)}`);
      if (typeof node.width === 'number') tokens.push(`w=${Math.round(node.width)}`);
      if (typeof node.height === 'number') tokens.push(`h=${Math.round(node.height)}`);
      if (typeof node.rotation === 'number' && node.rotation !== 0) {
        tokens.push(`rot=${Math.round(node.rotation * 100) / 100}`);
      }
    }
  }
  
  return tokens;
}

function buildAbsolutePositionTokens(node) {
  const tokens = [];
  const parent = node.parent;
  const isInAutoLayout = parent && (parent.layoutMode === 'HORIZONTAL' || parent.layoutMode === 'VERTICAL');
  
  if (!isInAutoLayout) {
    if (typeof node.x === 'number') tokens.push(`x=${Math.round(node.x)}`);
    if (typeof node.y === 'number') tokens.push(`y=${Math.round(node.y)}`);
    if (typeof node.width === 'number') tokens.push(`w=${Math.round(node.width)}`);
    if (typeof node.height === 'number') tokens.push(`h=${Math.round(node.height)}`);
    if (typeof node.rotation === 'number' && node.rotation !== 0) {
      tokens.push(`rot=${Math.round(node.rotation * 100) / 100}`);
    }
  }
  
  return tokens;
}

function exportNodeToDSL(node) {
  let parts = [];
  
  const typePrefix = getNodeTypePrefix(node);
  if (typePrefix) {
    parts.push(typePrefix);
  }
  
  if ('layoutMode' in node && (node.layoutMode === 'HORIZONTAL' || node.layoutMode === 'VERTICAL')) {
    parts.push(node.layoutMode === 'HORIZONTAL' ? 'auto_h' : 'auto_v');
    const alignToken = buildAlignmentTokenAuto(node);
    if (alignToken) parts.push(alignToken);
    if (node.layoutWrap === 'WRAP' || node.layoutWrap === true) {
      parts.push('wrap');
    }
    if (typeof node.itemSpacing === 'number' && node.itemSpacing !== 0) {
      parts.push(`${Math.round(node.itemSpacing)}`);
    }
    if ((node.layoutWrap === 'WRAP' || node.layoutWrap === true) && 
        'counterAxisSpacing' in node && typeof node.counterAxisSpacing === 'number' && node.counterAxisSpacing !== 0) {
      parts.push(`vsp=${Math.round(node.counterAxisSpacing)}`);
    }
    parts.push(buildWidthTokenAuto(node));
    parts.push(buildHeightTokenAuto(node));
    const pad = buildPaddingToken(node);
    if (pad) parts.push(pad);
    if (node.clipsContent) {
      parts.push('clip=true');
    }
  } else {
    const parent = node.parent;
    const isInAutoLayout = parent && (parent.layoutMode === 'HORIZONTAL' || parent.layoutMode === 'VERTICAL');
    if (!isInAutoLayout) {
      parts.push(`fixedw=${Math.round(node.width)}`);
      parts.push(`fixedh=${Math.round(node.height)}`);
    }
    const cons = buildConstraintsTokens(node);
    parts = parts.concat(cons);
  }
  
  const childTokens = buildChildLayoutTokens(node);
  parts = parts.concat(childTokens);
  
  if (node.type === 'TEXT' && node.textAutoResize) {
    const resize = node.textAutoResize;
    if (resize === 'WIDTH_AND_HEIGHT') {
      if (!childTokens.some(t => t.startsWith('hugw'))) parts.push('hugw');
      if (!childTokens.some(t => t.startsWith('hugh'))) parts.push('hugh');
    } else if (resize === 'HEIGHT') {
      if (!childTokens.some(t => t.startsWith('fixedw'))) {
        if (typeof node.width === 'number') {
          parts.push(`fixedw=${Math.round(node.width)}`);
        }
      }
      if (!childTokens.some(t => t.startsWith('hugh'))) parts.push('hugh');
    } else if (resize === 'NONE') {
      if (!childTokens.some(t => t.startsWith('fixedw'))) {
        if (typeof node.width === 'number') {
          parts.push(`fixedw=${Math.round(node.width)}`);
        }
      }
      if (!childTokens.some(t => t.startsWith('fixedh'))) {
        if (typeof node.height === 'number') {
          parts.push(`fixedh=${Math.round(node.height)}`);
        }
      }
    }
  }
  
  const absTokens = buildAbsolutePositionTokens(node);
  parts = parts.concat(absTokens);

  const fillTok = buildFillToken(node);
  if (fillTok) parts.push(fillTok);
  const strokeTok = buildStrokeToken(node);
  if (strokeTok) parts.push(strokeTok);
  const opTok = buildOpacityToken(node);
  if (opTok) parts.push(opTok);
  const blendTok = buildBlendToken(node);
  if (blendTok) parts.push(blendTok);
  const radTok = buildRadiusToken(node);
  if (radTok) parts.push(radTok);
  const effectToks = buildEffectsTokens(node);
  parts = parts.concat(effectToks);

  const textToks = buildTextTokens(node);
  parts = parts.concat(textToks);

  if ('visible' in node && node.visible === false) {
    parts.push('vis=false');
  }
  if ('locked' in node && node.locked === true) {
    parts.push('lock=true');
  }

  if (parts.length <= (typePrefix ? 1 : 0)) return null;
  return parts.join(':');
}

// ENCODER: Process node tree recursively
function encodeNodeTree(node, includeChildren) {
  const dsl = exportNodeToDSL(node);
  if (dsl) {
    node.name = dsl;
  }
  if (includeChildren && 'children' in node && Array.isArray(node.children)) {
    for (const child of node.children) {
      encodeNodeTree(child, includeChildren);
    }
  }
}

// ============================================================================
// DECODER (parseParams and related functions from code_ref.js)
// ============================================================================

// Async helper
function __awaiter(thisArg, _arguments, P, generator) {
  function adopt(value) { return value instanceof P ? value : new P(function (resolve) { resolve(value); }); }
  return new (P || (P = Promise))(function (resolve, reject) {
    function fulfilled(value) { try { step(generator.next(value)); } catch (e) { reject(e); } }
    function rejected(value) { try { step(generator["throw"](value)); } catch (e) { reject(e); } }
    function step(result) { result.done ? resolve(result.value) : adopt(result.value).then(fulfilled, rejected); }
    step((generator = generator.apply(thisArg, _arguments || [])).next());
  });
}

function styleFromWeight(weight) {
  if (typeof weight === 'string') {
    const s = weight.trim();
    return s || undefined;
  }
  if (typeof weight !== 'number') return undefined;
  const w = Math.round(weight);
  if (w <= 150) return 'Thin';
  if (w <= 250) return 'Extra Light';
  if (w <= 350) return 'Light';
  if (w <= 450) return 'Regular';
  if (w <= 550) return 'Medium';
  if (w <= 650) return 'Semi Bold';
  if (w <= 750) return 'Bold';
  if (w <= 850) return 'Extra Bold';
  return 'Black';
}

function isGeom(node) {
  return ['RECTANGLE', 'VECTOR', 'ELLIPSE', 'POLYGON', 'STAR', 'BOOLEAN_OPERATION', 'LINE'].indexOf(node.type) >= 0;
}

function getUniformCornerRadius(n) {
  const keys = ['cornerRadius', 'topLeftRadius'];
  for (const k of keys)
    if (typeof n[k] === 'number') return n[k];
  return undefined;
}

async function ensureFontsLoadedForText(txt) {
  try {
    const len = (txt.characters || '').length;
    const fonts = len > 0 ? txt.getRangeAllFontNames(0, len) : [];
    const toLoad = Array.isArray(fonts) ? fonts : [];
    try {
      const fn = txt.fontName;
      if (fn && fn !== host.mixed) toLoad.push(fn);
    } catch (e) {}
    const seen = new Set();
    for (const f of toLoad) {
      const key = `${f.family}__${f.style}`;
      if (seen.has(key)) continue;
      seen.add(key);
      await host.loadFontAsync(f);
    }
  } catch (e) {}
}

function unmaskChildrenShallow(frame) {
  let changed = 0;
  const direct = frame.children;
  for (const ch of direct) {
    try {
      if (typeof ch.isMask === 'boolean' && ch.isMask) {
        ch.isMask = false;
        changed++;
      }
    } catch (e) {}
  }
  for (const ch of direct) {
    if (!('children' in ch)) continue;
    const maybeChildren = ch.children;
    if (!maybeChildren) continue;
    for (const sub of maybeChildren) {
      try {
        if (typeof sub.isMask === 'boolean' && sub.isMask) {
          sub.isMask = false;
          changed++;
        }
      } catch (e) {}
    }
  }
  return changed;
}

function getBackmostGeometryShallow(frame) {
  const children = frame.children;
  if (!children || children.length === 0) return null;
  if (isGeom(children[0])) return children[0];
  for (const ch of children) {
    if (isGeom(ch)) return ch;
  }
  return null;
}

function copyCornerRadius(from, to) {
  if (typeof from.cornerRadius === 'number') {
    to.cornerRadius = from.cornerRadius;
    return;
  }
  const keys = ['topLeftRadius', 'topRightRadius', 'bottomRightRadius', 'bottomLeftRadius'];
  let applied = false;
  for (const k of keys) {
    if (typeof from[k] === 'number') {
      to[k] = from[k];
      applied = true;
    }
  }
  if (!applied) {
    const r = getUniformCornerRadius(from);
    if (typeof r === 'number') to.cornerRadius = r;
  }
}

function applyGeometryStyleToFrame(geom, frame) {
  try { if (geom.fills !== undefined) frame.fills = geom.fills; } catch (e) {}
  try { if (geom.strokes !== undefined) frame.strokes = geom.strokes; } catch (e) {}
  try { if (geom.strokeWeight !== undefined) frame.strokeWeight = geom.strokeWeight; } catch (e) {}
  try { if (geom.strokeAlign !== undefined) frame.strokeAlign = geom.strokeAlign; } catch (e) {}
  try { if (geom.strokeCap !== undefined) frame.strokeCap = geom.strokeCap; } catch (e) {}
  try { if (geom.strokeJoin !== undefined) frame.strokeJoin = geom.strokeJoin; } catch (e) {}
  try { if (geom.dashPattern !== undefined) frame.dashPattern = geom.dashPattern; } catch (e) {}
  try { if (geom.effects !== undefined) frame.effects = geom.effects; } catch (e) {}
  try { if (geom.opacity !== undefined) frame.opacity = geom.opacity; } catch (e) {}
  try { if (geom.blendMode !== undefined) frame.blendMode = geom.blendMode; } catch (e) {}
  try { copyCornerRadius(geom, frame); } catch (e) {}
}

function applyBgTokenToFrame(frame, params) {
  const fills = frame.fills || [];
  if (params && (params.fillPaint || params.clearFill)) return;
  if (params.bgToken === 'f') {
    if (Array.isArray(fills) && fills.length > 1) {
      const filtered = fills.filter(p => {
        if (!p || p.type !== 'SOLID') return true;
        const rgbWhite = p.color.r >= 0.98 && p.color.g >= 0.98 && p.color.b >= 0.98;
        const op = (p.opacity !== undefined ? p.opacity : 1);
        return !(rgbWhite && op >= 0.98);
      });
      frame.fills = filtered;
    } else {
      frame.fills = [];
    }
  } else {
    const hasOnlyWhiteFill = Array.isArray(fills) && fills.length === 1 &&
      fills[0].type === 'SOLID' &&
      fills[0].color.r >= 0.98 && fills[0].color.g >= 0.98 && fills[0].color.b >= 0.98 &&
      ((fills[0].opacity !== undefined ? fills[0].opacity : 1) >= 0.98);
    if (hasOnlyWhiteFill && params.bgToken !== 't') {
      frame.fills = [];
    }
  }
}

function applyDirectivesFromName(frame) {
  const params = parseParams(frame.name || '');
  applyBgTokenToFrame(frame, params);
  applyStyleTokensToNode(frame, params);
  if (params.clip === true) {
    frame.clipsContent = true;
  } else if (params.clip === false) {
    unmaskChildrenShallow(frame);
  }
  if (params.type) {
    frame.layoutMode = params.type;
    if (typeof params.spacing === 'number') frame.itemSpacing = params.spacing;
    try {
      if (typeof params.counterSpacing === 'number') frame.counterAxisSpacing = params.counterSpacing;
    } catch (e) {}
    if (params.paddingFull && params.paddingFull.length === 4) {
      const [t, r, b, l] = params.paddingFull;
      frame.paddingTop = t;
      frame.paddingRight = r;
      frame.paddingBottom = b;
      frame.paddingLeft = l;
    }
    if ('layoutWrap' in frame && params.wrap) frame.layoutWrap = 'WRAP';
  }
  if (params.align && (frame.layoutMode === 'HORIZONTAL' || frame.layoutMode === 'VERTICAL')) {
    const vChar = params.align[0];
    const hChar = params.align[1];
    const map = (c) => c === 'C' ? 'CENTER' : (c === 'T' || c === 'L' ? 'MIN' : 'MAX');
    const vert = map(vChar);
    const horiz = map(hChar);
    if (frame.layoutMode === 'HORIZONTAL') {
      frame.primaryAxisAlignItems = horiz;
      frame.counterAxisAlignItems = vert;
    } else {
      frame.primaryAxisAlignItems = vert;
      frame.counterAxisAlignItems = horiz;
    }
  }
  if (params.resizeW === 'HUG') frame.primaryAxisSizingMode = 'AUTO';
  if (typeof params.fixedW === 'number') {
    frame.primaryAxisSizingMode = 'FIXED';
    frame.resize(params.fixedW, frame.height);
  }
  if (params.resizeH === 'HUG') frame.counterAxisSizingMode = 'AUTO';
  if (typeof params.fixedH === 'number') {
    frame.counterAxisSizingMode = 'FIXED';
    frame.resize(frame.width, params.fixedH);
  }
}

function processFrameIfClipTrue(frame) {
  const params = parseParams(frame.name || '');
  if (params.clip !== true) return;
  frame.clipsContent = true;
}

function applyStyleTokensToNode(node, params) {
  try {
    if ('fills' in node) {
      if (params.clearFill) {
        node.fills = [];
      } else if (params.fillPaint) {
        node.fills = [params.fillPaint];
      } else if (params.glassOpacity !== undefined) {
        const op = Math.min(1, Math.max(0, params.glassOpacity));
        node.fills = [{ type: 'SOLID', color: { r: 1, g: 1, b: 1 }, opacity: op }];
      }
    }
  } catch (e) {}
  try {
    if ('strokes' in node && params.stroke) {
      const st = params.stroke;
      if (st.paint) node.strokes = [st.paint];
      else node.strokes = [];
      if (typeof st.weight === 'number' && 'strokeWeight' in node) node.strokeWeight = st.weight;
      if (st.align && 'strokeAlign' in node) node.strokeAlign = st.align;
    }
  } catch (e) {}
  try {
    if (params.effects !== undefined && 'effects' in node) node.effects = params.effects;
  } catch (e) {}
  try {
    if (node.type === 'RECTANGLE' || node.type === 'FRAME') {
      if (Array.isArray(params.radius) && params.radius.length === 4) {
        const [tl, tr, br, bl] = params.radius;
        node.topLeftRadius = tl;
        node.topRightRadius = tr;
        node.bottomRightRadius = br;
        node.bottomLeftRadius = bl;
      } else if (typeof params.radius === 'number') {
        node.cornerRadius = params.radius;
      }
    }
  } catch (e) {}
  try {
    if (typeof params.opacity === 'number' && 'opacity' in node) node.opacity = params.opacity;
  } catch (e) {}
  try {
    if (typeof params.blend === 'string' && params.blend && 'blendMode' in node) node.blendMode = params.blend;
  } catch (e) {}
}

function applyGenericPropsToNode(node, params) {
  try { if (typeof params.visible === 'boolean') node.visible = params.visible; } catch (e) {}
  try { if (typeof params.locked === 'boolean') node.locked = params.locked; } catch (e) {}
  try { if (typeof params.x === 'number') node.x = params.x; } catch (e) {}
  try { if (typeof params.y === 'number') node.y = params.y; } catch (e) {}
  try {
    if (typeof params.w === 'number' || typeof params.h === 'number') {
      const w = typeof params.w === 'number' ? params.w : node.width;
      const h = typeof params.h === 'number' ? params.h : node.height;
      if (typeof w === 'number' && typeof h === 'number' && 'resize' in node) node.resize(w, h);
    }
  } catch (e) {}
  try { if (typeof params.rotation === 'number') node.rotation = params.rotation; } catch (e) {}
}

function convertGroupToFrameIfNeeded(group) {
  const params = parseParams(group.name || '');
  const needsFrame = !!params.explicitFrame ||
    !!params.type ||
    params.resizeW === 'FILL' || params.resizeH === 'FILL' ||
    params.resizeW === 'HUG' || params.resizeH === 'HUG' ||
    typeof params.fixedW === 'number' || typeof params.fixedH === 'number';
  if (!needsFrame) return null;
  const parent = group.parent;
  if (!parent) return null;
  const idx = parent.children.indexOf(group);
  const fr = host.createFrame();
  fr.name = group.name;
  fr.x = group.x;
  fr.y = group.y;
  try { fr.resize(group.width, group.height); } catch (e) {}
  const children = [...group.children];
  for (const ch of children) fr.appendChild(ch);
  parent.insertChild(idx, fr);
  try {
    if (group.locked) group.locked = false;
    group.remove();
  } catch (e) {}
  applyGenericPropsToNode(fr, params);
  applyStyleTokensToNode(fr, params);
  applyDirectivesFromName(fr);
  try { applyChildLayoutTokens(fr); } catch (e) {}
  processFrameIfClipTrue(fr);
  return fr;
}

function applyChildLayoutTokens(node) {
  const p = parseParams(node.name || '');
  try { if (p.childAlign) node.layoutAlign = p.childAlign; } catch (e) {}
  try { if (typeof p.childGrow === 'number') node.layoutGrow = p.childGrow; } catch (e) {}
  try { if (typeof p.minW === 'number') node.minWidth = p.minW; } catch (e) {}
  try { if (typeof p.maxW === 'number') node.maxWidth = p.maxW; } catch (e) {}
  try { if (typeof p.minH === 'number') node.minHeight = p.minH; } catch (e) {}
  try { if (typeof p.maxH === 'number') node.maxHeight = p.maxH; } catch (e) {}
  try {
    if (p.resizeW === 'FILL') {
      try { node.layoutSizingHorizontal = 'FILL'; } catch (e) {}
    } else if (p.resizeW === 'HUG') {
      try { node.layoutSizingHorizontal = 'HUG'; } catch (e) {}
    } else if (typeof p.fixedW === 'number') {
      try { node.layoutSizingHorizontal = 'FIXED'; } catch (e) {}
      try { if ('resize' in node) node.resize(p.fixedW, node.height); } catch (e) {}
    }
    if (p.resizeH === 'FILL') {
      try { node.layoutSizingVertical = 'FILL'; } catch (e) {}
    } else if (p.resizeH === 'HUG') {
      try { node.layoutSizingVertical = 'HUG'; } catch (e) {}
    } else if (typeof p.fixedH === 'number') {
      try { node.layoutSizingVertical = 'FIXED'; } catch (e) {}
      try { if ('resize' in node) node.resize(node.width, p.fixedH); } catch (e) {}
    }
  } catch (e) {}
  try {
    if (p.layoutPos === 'ABSOLUTE') {
      node.layoutPositioning = 'ABSOLUTE';
    } else if (p.layoutPos === 'AUTO') {
      node.layoutPositioning = 'AUTO';
    }
  } catch (e) {}
  try {
    const cur = node.constraints || { horizontal: 'MIN', vertical: 'MIN' };
    if (p.constraints) {
      cur.horizontal = p.constraints.horizontal || cur.horizontal;
      cur.vertical = p.constraints.vertical || cur.vertical;
    }
    if (p.conH) cur.horizontal = p.conH;
    if (p.conV) cur.vertical = p.conV;
    if (p.constraints || p.conH || p.conV) node.constraints = cur;
  } catch (e) {}
  try {
    const isAbs = (p.layoutPos === 'ABSOLUTE') || (node.layoutPositioning === 'ABSOLUTE');
    if (isAbs) {
      if (typeof p.x === 'number') {
        try { node.x = p.x; } catch (e) {}
      }
      if (typeof p.y === 'number') {
        try { node.y = p.y; } catch (e) {}
      }
      if (typeof p.w === 'number' || typeof p.h === 'number') {
        const w = typeof p.w === 'number' ? p.w : node.width;
        const h = typeof p.h === 'number' ? p.h : node.height;
        if (typeof w === 'number' && typeof h === 'number' && 'resize' in node) {
          try { node.resize(w, h); } catch (e) {}
        }
      }
      if (typeof p.rotation === 'number') {
        try { node.rotation = p.rotation; } catch (e) {}
      }
    }
  } catch (e) {}
  try {
    if ((p.centerX || p.centerY) && node.parent && typeof node.parent.width === 'number' && typeof node.parent.height === 'number') {
      const par = node.parent;
      const hasAL = par.layoutMode === 'HORIZONTAL' || par.layoutMode === 'VERTICAL';
      if (!hasAL) {
        if (p.centerX) {
          try { node.x = (par.width - node.width) / 2; } catch (e) {}
        }
        if (p.centerY) {
          try { node.y = (par.height - node.height) / 2; } catch (e) {}
        }
      }
    }
  } catch (e) {}
}

async function applyTextTokensToTextNode(node, p) {
  try {
    await ensureFontsLoadedForText(node);
  } catch (e) {}
  try {
    if (p.ft || p.fw) {
      const style = styleFromWeight(p.fw) || 'Regular';
      if (p.ft) {
        try {
          await host.loadFontAsync({ family: p.ft, style });
        } catch (e) {}
        node.fontName = { family: p.ft, style };
      } else {
        const cur = node.fontName;
        if (cur && cur !== host.mixed) {
          try {
            await host.loadFontAsync({ family: cur.family, style });
          } catch (e) {}
          node.fontName = { family: cur.family, style };
        }
      }
    }
  } catch (e) {}
  try { if (typeof p.fs === 'number') node.fontSize = p.fs; } catch (e) {}
  try {
    if (p.lh) {
      if (p.lh.unit === 'AUTO') node.lineHeight = { unit: 'AUTO' };
      else if (p.lh.unit === 'PIXELS') node.lineHeight = { unit: 'PIXELS', value: p.lh.value };
      else if (p.lh.unit === 'PERCENT') node.lineHeight = { unit: 'PERCENT', value: p.lh.value };
    }
  } catch (e) {}
  try {
    if (p.ls) {
      if (p.ls.unit === 'PIXELS') node.letterSpacing = { unit: 'PIXELS', value: p.ls.value };
      else if (p.ls.unit === 'PERCENT') node.letterSpacing = { unit: 'PERCENT', value: p.ls.value };
    }
  } catch (e) {}
  try { if (p.ta) node.textAlignHorizontal = p.ta; } catch (e) {}
  try { if (p.va) node.textAlignVertical = p.va; } catch (e) {}
  try {
    const hugW = p.resizeW === 'HUG';
    const hugH = p.resizeH === 'HUG';
    const hasFixedW = typeof p.fixedW === 'number';
    const hasFixedH = typeof p.fixedH === 'number';
    const fixedWVal = hasFixedW ? p.fixedW : undefined;
    const fixedHVal = hasFixedH ? p.fixedH : undefined;
    if (hugW && hugH) {
      node.textAutoResize = 'WIDTH_AND_HEIGHT';
    } else if (!hugW && hugH && hasFixedW) {
      node.textAutoResize = 'HEIGHT';
      try {
        if (typeof fixedWVal === 'number') node.resize(fixedWVal, node.height);
      } catch (e) {}
    } else if (!hugW && !hugH && hasFixedW && hasFixedH) {
      node.textAutoResize = 'NONE';
      try {
        if (typeof fixedWVal === 'number' && typeof fixedHVal === 'number') node.resize(fixedWVal, fixedHVal);
      } catch (e) {}
    } else if (p.txt) {
      node.textAutoResize = p.txt;
    } else if (typeof p.wrap === 'boolean') {
      node.textAutoResize = p.wrap ? 'HEIGHT' : 'WIDTH_AND_HEIGHT';
    }
  } catch (e) {}
  try { if (p.textFill) node.fills = [p.textFill]; } catch (e) {}
  try { if (p.decor) node.textDecoration = p.decor; } catch (e) {}
  try { if (p.tcase) node.textCase = p.tcase; } catch (e) {}
  try { if (typeof p.ps === 'number') node.paragraphSpacing = p.ps; } catch (e) {}
  try { if (typeof p.pi === 'number') node.paragraphIndent = p.pi; } catch (e) {}
  try {
    if ((p.centerX || p.centerY) && node.parent && typeof node.parent.width === 'number' && typeof node.parent.height === 'number') {
      const par = node.parent;
      const hasAL = par.layoutMode === 'HORIZONTAL' || par.layoutMode === 'VERTICAL';
      if (!hasAL) {
        if (p.centerX) {
          try { node.x = (par.width - node.width) / 2; } catch (e) {}
        }
        if (p.centerY) {
          try { node.y = (par.height - node.height) / 2; } catch (e) {}
        }
      }
    }
  } catch (e) {}
}

// parseParams - the main DSL parser (from code_ref.js)
function parseParams(name) {
  const parts = name.split(":").map(s => s.trim()).filter(Boolean);
  const params = {};
  
  function parseHexPaint(src) {
    const s = src.trim().toLowerCase();
    let hex = s;
    let opacity;
    const at = s.indexOf('@');
    if (at >= 0) {
      hex = s.slice(0, at);
      const opStr = s.slice(at + 1);
      const op = Number(opStr);
      if (!isNaN(op)) opacity = Math.min(1, Math.max(0, op));
    }
    if (hex === 'white') hex = '#ffffff';
    if (hex === 'black') hex = '#000000';
    const m = /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(hex);
    if (!m) return undefined;
    const raw = m[1];
    let r = 0, g = 0, b = 0, a = 255;
    if (raw.length === 3) {
      r = parseInt(raw[0] + raw[0], 16);
      g = parseInt(raw[1] + raw[1], 16);
      b = parseInt(raw[2] + raw[2], 16);
    } else if (raw.length === 6) {
      r = parseInt(raw.slice(0, 2), 16);
      g = parseInt(raw.slice(2, 4), 16);
      b = parseInt(raw.slice(4, 6), 16);
    } else if (raw.length === 8) {
      r = parseInt(raw.slice(0, 2), 16);
      g = parseInt(raw.slice(2, 4), 16);
      b = parseInt(raw.slice(4, 6), 16);
      a = parseInt(raw.slice(6, 8), 16);
    }
    const p = { type: 'SOLID', color: { r: r / 255, g: g / 255, b: b / 255 } };
    const opFromA = a / 255;
    const finalOpacity = opacity !== undefined ? opacity : (opFromA < 1 ? opFromA : undefined);
    if (finalOpacity !== undefined) p.opacity = finalOpacity;
    return p;
  }
  
  function parseCornerRadius(token) {
    const nums = token.split(',').map(n => Number(n));
    if (nums.some(isNaN)) return undefined;
    if (nums.length === 1) return nums[0];
    if (nums.length === 4) return nums;
    return undefined;
  }
  
  function rgbaFromPaint(p) {
    if (!p || p.type !== 'SOLID') return undefined;
    const a = typeof p.opacity === 'number' ? p.opacity : 1;
    return { r: p.color.r, g: p.color.g, b: p.color.b, a };
  }
  
  function parseShadowToken(raw, effectType) {
    const parts = raw.split(',');
    if (parts.length < 3) return undefined;
    const dx = Number(parts[0]);
    const dy = Number(parts[1]);
    const blur = Number(parts[2]);
    const spread = parts.length >= 4 && parts[3] && !/^#|[a-z]/i.test(parts[3]) ? Number(parts[3]) : undefined;
    let colorStr;
    if (parts.length >= 4) {
      const last = parts[parts.length - 1];
      if (/^#|[a-z]/i.test(last)) colorStr = last;
    }
    const paint = colorStr ? parseHexPaint(colorStr) : parseHexPaint('#000000@0.25');
    const rgba = rgbaFromPaint(paint);
    if (isNaN(dx) || isNaN(dy) || isNaN(blur) || !rgba) return undefined;
    const eff = { type: effectType, color: rgba, offset: { x: dx, y: dy }, radius: blur, visible: true };
    if (typeof spread === 'number' && !isNaN(spread)) eff.spread = spread;
    return eff;
  }
  
  function parsePaddingToken(token) {
    const nums = token.split("_").map(n => Number(n));
    if (nums.some(isNaN)) return undefined;
    if (nums.length === 2) {
      const [v, h] = nums;
      return [v, h, v, h];
    }
    if (nums.length === 4) {
      const [t, r, b, l] = nums;
      return [t, r, b, l];
    }
    return undefined;
  }
  
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    const low = part.toLowerCase();
    
    if (low === 'frame' || low === 'type=frame') { params.explicitFrame = true; continue; }
    if (low.startsWith('auto_h')) { params.type = 'HORIZONTAL'; continue; }
    if (low.startsWith('auto_v')) { params.type = 'VERTICAL'; continue; }
    if (low === 'wrap') { params.wrap = true; continue; }
    if (/^\d+$/.test(part)) { params.spacing = Number(part); continue; }
    if (/^(vsp|gapv|gapy|vspace|rowgap|csp)=\d+$/i.test(part)) { params.counterSpacing = Number(part.split('=')[1]); continue; }
    if (/^\d+(?:_\d+){1,3}$/.test(part)) {
      const p = parsePaddingToken(part);
      if (p) params.paddingFull = p;
      continue;
    }
    if (low === 'hugw') { params.resizeW = 'HUG'; continue; }
    if (low === 'hugh') { params.resizeH = 'HUG'; continue; }
    if (low === 'fillw') { params.resizeW = 'FILL'; continue; }
    if (low === 'fillh') { params.resizeH = 'FILL'; continue; }
    if (/^fixedw=\d+$/i.test(part)) { params.fixedW = Number(part.split('=')[1]); continue; }
    if (/^fixedh=\d+$/i.test(part)) { params.fixedH = Number(part.split('=')[1]); continue; }
    if (/^bg[-_=]t$/i.test(low)) { params.bgToken = 't'; continue; }
    if (/^bg[-_=]f$/i.test(low)) { params.bgToken = 'f'; continue; }
    if (/^(bg|fill)=/i.test(part)) {
      const value = part.split('=')[1];
      const p = parseHexPaint(value);
      if (p) params.fillPaint = p;
      continue;
    }
    if (low.startsWith('bg=fff') || low.startsWith('bg=white')) { params.fillPaint = parseHexPaint('#ffffff'); continue; }
    if (low.startsWith('bg=none')) { params.clearFill = true; continue; }
    if (/^stroke=/i.test(part)) {
      const val = part.split('=')[1] || '';
      const [wStr, colStr, alignStr] = val.split(',');
      const w = Number(wStr);
      const paint = colStr ? parseHexPaint(colStr) : undefined;
      const alignMap = { inside: 'INSIDE', outside: 'OUTSIDE', center: 'CENTER' };
      const align = alignStr ? (alignMap[alignStr.toLowerCase()] || 'CENTER') : 'CENTER';
      if (!isNaN(w)) params.stroke = { weight: w, paint, align };
      continue;
    }
    if (/^r=/i.test(part)) {
      const v = part.split('=')[1] || '';
      const r = parseCornerRadius(v);
      if (r !== undefined) params.radius = r;
      continue;
    }
    if (/^op=/.test(low)) {
      const v = Number(part.split('=')[1]);
      if (!isNaN(v)) params.opacity = Math.min(1, Math.max(0, v));
      continue;
    }
    if (/^blend=/i.test(part)) { params.blend = (part.split('=')[1] || '').toUpperCase(); continue; }
    if (/^fx=/i.test(part)) {
      const v = (part.split('=')[1] || '').toUpperCase();
      if (v === 'NONE') { params.effects = []; continue; }
      const list = v.split(/[+|]/).map(s => s.trim()).filter(Boolean);
      const fx = [];
      for (const item of list) {
        const m1 = /^(GB|GAUSS|GAUSSIAN|LAYER|LB)[:=](\d+(\.\d+)?)$/.exec(item);
        if (m1) { fx.push({ type: 'LAYER_BLUR', radius: Number(m1[2]) }); continue; }
        const m2 = /^(BB|BACKGROUND)[:=](\d+(\.\d+)?)$/.exec(item);
        if (m2) { fx.push({ type: 'BACKGROUND_BLUR', radius: Number(m2[2]) }); continue; }
        const mGL = /^(GL|GLASS)[:=](\d+(\.\d+)?)(?:,(\d+(\.\d+)?))?$/i.exec(item);
        if (mGL) {
          const radius = Number(mGL[2]);
          fx.push({ type: 'BACKGROUND_BLUR', radius });
          if (mGL[4] !== undefined) {
            const op = Number(mGL[4]);
            if (!isNaN(op)) params.glassOpacity = Math.min(1, Math.max(0, op));
          }
          continue;
        }
        const m3 = /^DS[:=](.+)$/i.exec(item);
        if (m3) {
          const e = parseShadowToken(m3[1], 'DROP_SHADOW');
          if (e) fx.push(e);
          continue;
        }
        const m4 = /^IS[:=](.+)$/i.exec(item);
        if (m4) {
          const e = parseShadowToken(m4[1], 'INNER_SHADOW');
          if (e) fx.push(e);
          continue;
        }
      }
      params.effects = fx;
      continue;
    }
    if (/^ds=/i.test(part)) {
      const e = parseShadowToken(part.split('=')[1] || '', 'DROP_SHADOW');
      params.effects = [...(params.effects || []), ...(e ? [e] : [])];
      continue;
    }
    if (/^is=/i.test(part)) {
      const e = parseShadowToken(part.split('=')[1] || '', 'INNER_SHADOW');
      params.effects = [...(params.effects || []), ...(e ? [e] : [])];
      continue;
    }
    if (/^(vis|visible)=/i.test(part)) {
      const v = (part.split('=')[1] || '').toLowerCase();
      params.visible = !(v === 'false' || v === '0' || v === 'no');
      continue;
    }
    if (/^lock=/i.test(part)) {
      const v = (part.split('=')[1] || '').toLowerCase();
      params.locked = (v === 'true' || v === '1' || v === 'yes');
      continue;
    }
    if (/^x=-?\d+(\.\d+)?$/i.test(part)) { params.x = Number(part.split('=')[1]); continue; }
    if (/^y=-?\d+(\.\d+)?$/i.test(part)) { params.y = Number(part.split('=')[1]); continue; }
    if (/^w=\d+(\.\d+)?$/i.test(part)) { params.w = Number(part.split('=')[1]); continue; }
    if (/^h=\d+(\.\d+)?$/i.test(part)) { params.h = Number(part.split('=')[1]); continue; }
    if (/^rot=-?\d+(\.\d+)?$/i.test(part)) { params.rotation = Number(part.split('=')[1]); continue; }
    if (low === 'clip:true' || low === 'clip=true') { params.clip = true; continue; }
    if (low === 'clip:false' || low === 'clip=false') { params.clip = false; continue; }
    if (low === 'clip' && i + 1 < parts.length) {
      const next = parts[i + 1].toLowerCase();
      if (next === 'true') { params.clip = true; i++; continue; }
      if (next === 'false') { params.clip = false; i++; continue; }
    }
    if (/^(al|align|pos)=/i.test(part)) {
      const val = (part.split('=')[1] || '').toUpperCase();
      if (/^(TL|TC|TR|CL|CC|CR|BL|BC|BR)$/.test(val)) params.align = val;
      continue;
    }
    if (/^ch_align=/i.test(part)) { params.childAlign = (part.split('=')[1] || '').toUpperCase(); continue; }
    if (/^ch_grow=/i.test(part)) {
      const v = Number(part.split('=')[1]);
      if (!isNaN(v)) params.childGrow = v;
      continue;
    }
    if (/^minw=\d+$/i.test(part)) { params.minW = Number(part.split('=')[1]); continue; }
    if (/^maxw=\d+$/i.test(part)) { params.maxW = Number(part.split('=')[1]); continue; }
    if (/^minh=\d+$/i.test(part)) { params.minH = Number(part.split('=')[1]); continue; }
    if (/^maxh=\d+$/i.test(part)) { params.maxH = Number(part.split('=')[1]); continue; }
    if (/^ft=/i.test(part)) { params.ft = part.split('=')[1]; continue; }
    if (/^fw=/i.test(part)) {
      const v = part.split('=')[1];
      const n = Number(v);
      params.fw = isNaN(n) ? v : n;
      continue;
    }
    if (/^fs=/i.test(part)) {
      const n = Number(part.split('=')[1]);
      if (!isNaN(n)) params.fs = n;
      continue;
    }
    if (/^lh=/i.test(part)) {
      const v = (part.split('=')[1] || '').toUpperCase();
      if (v === 'AUTO') params.lh = { unit: 'AUTO' };
      else if (v.endsWith('PX')) {
        const n = Number(v.replace('PX', ''));
        if (!isNaN(n)) params.lh = { unit: 'PIXELS', value: n };
      } else if (v.endsWith('%')) {
        const n = Number(v.replace('%', ''));
        if (!isNaN(n)) params.lh = { unit: 'PERCENT', value: n };
      } else {
        const n = Number(v);
        if (!isNaN(n)) params.lh = { unit: 'PIXELS', value: n };
      }
      continue;
    }
    if (/^ls=/i.test(part)) {
      const v = (part.split('=')[1] || '').toUpperCase();
      if (v.endsWith('PX')) {
        const n = Number(v.replace('PX', ''));
        if (!isNaN(n)) params.ls = { unit: 'PIXELS', value: n };
      } else if (v.endsWith('%')) {
        const n = Number(v.replace('%', ''));
        if (!isNaN(n)) params.ls = { unit: 'PERCENT', value: n };
      } else {
        const n = Number(v);
        if (!isNaN(n)) params.ls = { unit: 'PIXELS', value: n };
      }
      continue;
    }
    if (/^ta=/i.test(part)) {
      const m = { L: 'LEFT', C: 'CENTER', R: 'RIGHT', J: 'JUSTIFIED', LEFT: 'LEFT', CENTER: 'CENTER', RIGHT: 'RIGHT', JUSTIFIED: 'JUSTIFIED' };
      const v = (part.split('=')[1] || '').toUpperCase();
      if (m[v]) params.ta = m[v];
      continue;
    }
    if (/^va=/i.test(part)) {
      const m = { T: 'TOP', C: 'CENTER', B: 'BOTTOM', TOP: 'TOP', CENTER: 'CENTER', BOTTOM: 'BOTTOM' };
      const v = (part.split('=')[1] || '').toUpperCase();
      if (m[v]) params.va = m[v];
      continue;
    }
    if (/^txt=/i.test(part)) {
      const v = (part.split('=')[1] || '').toUpperCase();
      const map = { AUTO: 'WIDTH_AND_HEIGHT', HUG: 'HEIGHT', FIXED: 'NONE' };
      if (map[v]) params.txt = map[v];
      continue;
    }
    if (/^color=/i.test(part)) {
      const v = part.split('=')[1] || '';
      const p = parseHexPaint(v);
      if (p) params.textFill = p;
      continue;
    }
    if (/^decor=/i.test(part)) {
      const v = (part.split('=')[1] || '').toUpperCase();
      const map = { NONE: 'NONE', UNDER: 'UNDERLINE', THROUGH: 'STRIKETHROUGH' };
      if (map[v]) params.decor = map[v];
      continue;
    }
    if (/^case=/i.test(part)) {
      const v = (part.split('=')[1] || '').toUpperCase();
      const map = { ORIG: 'ORIGINAL', UPPER: 'UPPER', LOWER: 'LOWER', TITLE: 'TITLE', SMALL: 'SMALL_CAPS', SMALL_FORCED: 'SMALL_CAPS_FORCED' };
      if (map[v]) params.tcase = map[v];
      continue;
    }
    if (/^ps=/i.test(part)) {
      const n = Number(part.split('=')[1]);
      if (!isNaN(n)) params.ps = n;
      continue;
    }
    if (/^pi=/i.test(part)) {
      const n = Number(part.split('=')[1]);
      if (!isNaN(n)) params.pi = n;
      continue;
    }
    if (/^trim=/i.test(part)) { params.trim = (part.split('=')[1] || '').toUpperCase(); continue; }
    if (/^wrap=/i.test(part)) {
      const v = (part.split('=')[1] || '').toUpperCase();
      params.wrap = v === 'ON' ? true : v === 'OFF' ? false : params.wrap;
      continue;
    }
    if (low === 'abs' || low === 'ignore_al' || low === 'ignoreal' || low === 'ignore-auto-layout') { params.layoutPos = 'ABSOLUTE'; continue; }
    if (/^(pos|layout)=/i.test(part)) {
      const v = (part.split('=')[1] || '').toUpperCase();
      if (v === 'ABS' || v === 'ABSOLUTE') { params.layoutPos = 'ABSOLUTE'; continue; }
      if (v === 'AUTO' || v === 'FLOW') { params.layoutPos = 'AUTO'; continue; }
    }
    if (/^(con|constraints)=/i.test(part)) {
      const v = (part.split('=')[1] || '').toUpperCase();
      const map2D = {
        TL: { horizontal: 'MIN', vertical: 'MIN' },
        TC: { horizontal: 'CENTER', vertical: 'MIN' },
        TR: { horizontal: 'MAX', vertical: 'MIN' },
        CL: { horizontal: 'MIN', vertical: 'CENTER' },
        CC: { horizontal: 'CENTER', vertical: 'CENTER' },
        CR: { horizontal: 'MAX', vertical: 'CENTER' },
        BL: { horizontal: 'MIN', vertical: 'MAX' },
        BC: { horizontal: 'CENTER', vertical: 'MAX' },
        BR: { horizontal: 'MAX', vertical: 'MAX' }
      };
      const m = map2D[v];
      if (m) params.constraints = m;
      continue;
    }
    if (/^conh=/i.test(part)) {
      const v = (part.split('=')[1] || '').toUpperCase();
      if (/^(MIN|CENTER|MAX|STRETCH|SCALE)$/.test(v)) params.conH = v;
      continue;
    }
    if (/^conv=/i.test(part)) {
      const v = (part.split('=')[1] || '').toUpperCase();
      if (/^(MIN|CENTER|MAX|STRETCH|SCALE)$/.test(v)) params.conV = v;
      continue;
    }
    if (low === 'cx' || low === 'centerx' || low === 'center_x') { params.centerX = true; continue; }
    if (low === 'cy' || low === 'centery' || low === 'center_y') { params.centerY = true; continue; }
  }
  return params;
}

// DECODER: Process node tree recursively
async function decodeNodeTree(node, includeChildren, removeDSL) {
  if ((node.type === "FRAME" || node.type === "GROUP") && typeof node.name === "string") {
    const params = parseParams(node.name);
    if (node.type === 'GROUP') {
      const maybe = convertGroupToFrameIfNeeded(node);
      if (maybe) {
        if (includeChildren) {
          for (const child of maybe.children) {
            await decodeNodeTree(child, includeChildren, removeDSL);
          }
        }
        return;
      }
    }
    if (node.type === 'FRAME') {
      const frame = node;
      const p = parseParams(frame.name);
      applyGenericPropsToNode(frame, p);
      applyDirectivesFromName(frame);
      processFrameIfClipTrue(frame);
    }
    if (params.type && node.type === "FRAME") {
      const frame = node;
      frame.layoutMode = params.type;
      if (typeof params.spacing === "number") frame.itemSpacing = params.spacing;
      try {
        if (typeof params.counterSpacing === 'number') frame.counterAxisSpacing = params.counterSpacing;
      } catch (e) {}
      if (params.paddingFull && params.paddingFull.length === 4) {
        const [t, r, b, l] = params.paddingFull;
        frame.paddingTop = t;
        frame.paddingRight = r;
        frame.paddingBottom = b;
        frame.paddingLeft = l;
      }
      if ("layoutWrap" in frame && params.wrap) frame.layoutWrap = "WRAP";
      if (params.resizeW === "HUG") frame.primaryAxisSizingMode = "AUTO";
      if (typeof params.fixedW === "number") {
        frame.primaryAxisSizingMode = "FIXED";
        frame.resize(params.fixedW, frame.height);
      }
      if (params.resizeH === "HUG") frame.counterAxisSizingMode = "AUTO";
      if (typeof params.fixedH === "number") {
        frame.counterAxisSizingMode = "FIXED";
        frame.resize(frame.width, params.fixedH);
      }
    }
    if (node.type === 'GROUP' && node.children.length === 0) {
      node.remove();
      return;
    }
  }
  
  try { applyChildLayoutTokens(node); } catch (e) {}
  
  if (node.type === 'TEXT' && typeof node.name === 'string') {
    const p = parseParams((node.name || ''));
    try { applyGenericPropsToNode(node, p); } catch (e) {}
    try {
      await applyTextTokensToTextNode(node, p);
    } catch (e) {}
  } else if (typeof node.name === 'string') {
    try {
      const p = parseParams((node.name || ''));
      applyStyleTokensToNode(node, p);
      applyGenericPropsToNode(node, p);
    } catch (e) {}
  }
  
  // Remove DSL from name if requested
  if (removeDSL && typeof node.name === 'string') {
    const { dsl, cleanName } = extractDSLFromName(node.name);
    if (dsl) {
      node.name = cleanName || getDefaultNodeName(node);
    }
  }
  
  if (includeChildren && 'children' in node && Array.isArray(node.children)) {
    for (const child of node.children) {
      await decodeNodeTree(child, includeChildren, removeDSL);
    }
  }
}

// ============================================================================
// UI HANDLER
// ============================================================================

// Show UI
host.showUI(__html__, { width: 360, height: 480 });

host.ui.onmessage = async (msg) => {
  if (msg.type === 'encode') {
    const selection = host.currentPage.selection;
    if (!selection || selection.length === 0) {
      host.notify('Select one or more nodes to encode.');
      host.ui.postMessage({ type: 'result', action: 'encode', count: 0, logs: [] });
      return;
    }
    let count = 0;
    const logs = [];
    for (const node of selection) {
      try {
        encodeNodeTree(node, msg.includeChildren || false);
        count++;
        logs.push(node.name || 'unnamed');
      } catch (err) {
        console.error('Error encoding node', node && node.name, err);
      }
    }
    host.notify(`Encoded ${count} node(s) to DSL.`);
    host.ui.postMessage({ type: 'result', action: 'encode', count, logs });
  } else if (msg.type === 'decode') {
    const selection = host.currentPage.selection;
    if (!selection || selection.length === 0) {
      host.notify('Select one or more nodes to decode.');
      host.ui.postMessage({ type: 'result', action: 'decode', count: 0, logs: [] });
      return;
    }
    let count = 0;
    const logs = [];
    for (const node of selection) {
      try {
        await decodeNodeTree(node, msg.includeChildren || false, msg.removeDSL || false);
        count++;
        logs.push(node.name || 'unnamed');
      } catch (err) {
        console.error('Error decoding node', node && node.name, err);
      }
    }
    host.notify(`Decoded ${count} node(s) from DSL.`);
    host.ui.postMessage({ type: 'result', action: 'decode', count, logs });
  } else if (msg.type === 'close') {
    host.closePlugin();
  }
};
