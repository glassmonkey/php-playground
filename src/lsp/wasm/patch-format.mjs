/** Validate source whitespace without mistaking unified-diff context markers for source. */
export function validatePatchWhitespace(text) {
    if (text.includes('\r')) throw new Error('Patch must use LF delimiters');
    for (const [index,line] of text.split('\n').entries()) {
        const header=line.startsWith('+++ b/')||line==='+++ /dev/null';
        if(line.startsWith('+')&&!header&&/[\t ]$/.test(line))
            throw new Error(`Added source has trailing whitespace at patch line ${index+1}`);
        if(line.startsWith(' ')&&/^ +$/.test(line)&&line!==' ')
            throw new Error(`Whitespace-only context has source spaces at patch line ${index+1}`);
    }
}
