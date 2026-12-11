// Emit public address fixtures for reproducible BIP39 test inputs only.
// Run from a prepared Pledge v3 checkout. Never supply an actual wallet phrase.
package main

import (
	"encoding/json"
	"fmt"
	"os"

	"github.com/cosmos/cosmos-sdk/codec/address"
	"github.com/cosmos/cosmos-sdk/crypto/hd"
	"github.com/cosmos/go-bip39"
)

func main() {
	result := map[string]string{}
	for _, size := range []int{16, 32} {
		phrase, err := bip39.NewMnemonic(make([]byte, size))
		if err != nil {
			panic(err)
		}
		index := 0
		passphrase := ""
		if size == 32 {
			index = 7
			passphrase = "fixture"
		}
		for _, algo := range []interface {
			Derive() hd.DeriveFn
			Generate() hd.GenerateFn
		}{hd.Secp256k1, hd.MlDsa65} {
			for _, coin := range []int{330, 118} {
				path := fmt.Sprintf("m/44'/%d'/0'/0/%d", coin, index)
				seed, err := algo.Derive()(phrase, passphrase, path)
				if err != nil {
					panic(err)
				}
				key := algo.Generate()(seed).PubKey()
				addr, err := address.NewBech32Codec("terra").BytesToString(key.Address())
				if err != nil {
					panic(err)
				}
				result[fmt.Sprintf("%d/%s/%s", size, key.Type(), path)] = addr
			}
		}
	}
	if err := json.NewEncoder(os.Stdout).Encode(result); err != nil {
		panic(err)
	}
}
