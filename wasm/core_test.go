package main

import "testing"

func TestClean(t *testing.T) {
	if got := CleanForSpeech("**こんにちは** https://example.com/x [リンク](https://e.com)"); got != "こんにちは  リンク" {
		t.Fatalf("got %q", got)
	}
}
func TestSplit(t *testing.T) {
	s, rest := SplitSentences("はい。次は？途中")
	if len(s) != 2 || rest != "途中" {
		t.Fatalf("%v %q", s, rest)
	}
}
func TestMouth(t *testing.T) {
	if MouthForPhoneme("a") != "a" || MouthForPhoneme("A") != "closed" || MouthForPhoneme("k") != "closed" {
		t.Fatal("mouth mapping")
	}
}
