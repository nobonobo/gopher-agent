// Core text logic for the Gopher Agent web app, compiled to WebAssembly.
// JS glue keeps DOM, mic, audio and chibi-runtime; everything here is
// pure text processing so it is unit-testable natively.
package main

import (
	"encoding/json"
	"regexp"
	"strings"
)

var (
	urlRe  = regexp.MustCompile(`https?://\S+`)
	linkRe = regexp.MustCompile(`\[([^\]]*)\]\([^)]*\)`)
	markRe = regexp.MustCompile("[*_`#>]")
)

// CleanForSpeech strips Markdown/URLs before chibi-tts synthesis.
func CleanForSpeech(t string) string {
	t = linkRe.ReplaceAllString(t, "$1")
	t = urlRe.ReplaceAllString(t, "")
	t = markRe.ReplaceAllString(t, "")
	return strings.TrimSpace(t)
}

// SplitSentences extracts complete sentences (。！？!? or newline
// terminated) from buf, returning them plus the remainder.
func SplitSentences(buf string) (sentences []string, rest string) {
	start := 0
	for i, r := range buf {
		if strings.ContainsRune("。！？!?\n", r) {
			end := i + len(string(r))
			sentences = append(sentences, buf[start:end])
			start = end
		}
	}
	return sentences, buf[start:]
}

// MouthForPhoneme maps a chibi-tts phoneme symbol to a Gopher mouth
// shape; devoiced vowels/consonants/silence close the mouth.
func MouthForPhoneme(sym string) string {
	switch sym {
	case "a", "i", "u", "e", "o":
		return sym
	}
	return "closed"
}

// SplitResultJSON is the JS-facing shape of SplitSentences.
func SplitResultJSON(buf string) string {
	s, rest := SplitSentences(buf)
	if s == nil {
		s = []string{}
	}
	b, _ := json.Marshal(map[string]any{"sentences": s, "rest": rest})
	return string(b)
}
