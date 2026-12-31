import StyleDictionary from 'style-dictionary';

const px = ({ value, unit }) => Number((unit === 'rem' ? value * 16 : value).toFixed(3));
const isSize = (token) => token.$type === 'dimension' || token.$type === 'fontSize';
const size = (name, write) => StyleDictionary.registerTransform({ name, type: 'value', filter: isSize, transform: (token) => write(px(token.$value), token) });

size('dembrandt/swift', (n) => `CGFloat(${n})`);
size('dembrandt/compose', (n, token) => `${n}.${/font-?size|letter-?spacing/i.test(token.path.at(-1)) ? 'sp' : 'dp'}`);

StyleDictionary.registerTransform({ name: 'dembrandt/font', type: 'value', filter: (token) => token.$type === 'fontFamily', transform: (token) => JSON.stringify([token.$value].flat()[0]) });

export default {
  source: ['tokens.json'],
  platforms: {
    css: { expand: { include: ['typography'] }, transformGroup: 'css', buildPath: 'build/', files: [{ destination: 'tokens.css', format: 'css/variables' }] },
    ios: { expand: { include: ['typography', 'shadow'] }, transforms: ['attribute/cti', 'name/camel', 'color/UIColorSwift', 'dembrandt/font', 'dembrandt/swift'], buildPath: 'build/', files: [{ destination: 'Tokens.swift', format: 'ios-swift/class.swift', options: { className: 'Tokens' } }] },
    android: { expand: { include: ['typography', 'shadow'] }, transforms: ['attribute/cti', 'name/camel', 'color/composeColor', 'dembrandt/font', 'dembrandt/compose'], buildPath: 'build/', files: [{ destination: 'Tokens.kt', format: 'compose/object', options: { className: 'Tokens', packageName: 'tokens' } }] },
  },
};
