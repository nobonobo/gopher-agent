//go:build js && wasm

package main

import "syscall/js"

func main() {
	js.Global().Set("gopherCleanForSpeech", js.FuncOf(func(_ js.Value, args []js.Value) any {
		return CleanForSpeech(args[0].String())
	}))
	js.Global().Set("gopherSplitSentences", js.FuncOf(func(_ js.Value, args []js.Value) any {
		return SplitResultJSON(args[0].String())
	}))
	js.Global().Set("gopherMouthForPhoneme", js.FuncOf(func(_ js.Value, args []js.Value) any {
		return MouthForPhoneme(args[0].String())
	}))
	select {}
}
