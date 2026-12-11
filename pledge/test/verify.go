// Run from a prepared Pledge v3 checkout with a wallet REST export on stdin.
// The second argument is the account number, which is not carried in TxRaw.
package main

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"os"
	"strconv"

	"github.com/cosmos/cosmos-sdk/codec"
	"github.com/cosmos/cosmos-sdk/codec/address"
	types "github.com/cosmos/cosmos-sdk/codec/types"
	"github.com/cosmos/cosmos-sdk/crypto/keys/mldsa65"
	"github.com/cosmos/cosmos-sdk/crypto/keys/secp256k1"
	"github.com/cosmos/cosmos-sdk/std"
	"github.com/cosmos/cosmos-sdk/types/tx/signing"
	auth "github.com/cosmos/cosmos-sdk/x/auth/signing"
	"github.com/cosmos/cosmos-sdk/x/auth/tx"
	bank "github.com/cosmos/cosmos-sdk/x/bank/types"
	gov "github.com/cosmos/cosmos-sdk/x/gov/types/v1"
	staking "github.com/cosmos/cosmos-sdk/x/staking/types"
	txsigning "github.com/cosmos/cosmos-sdk/x/tx/signing"
	"github.com/cosmos/gogoproto/proto"
)

func check(err error) {
	if err != nil {
		panic(err)
	}
}

func main() {
	if len(os.Args) != 3 {
		panic("expected CHAIN_ID ACCOUNT_NUMBER")
	}
	number, err := strconv.ParseUint(os.Args[2], 10, 64)
	check(err)
	var request struct {
		TxBytes []byte `json:"tx_bytes"`
	}
	check(json.NewDecoder(os.Stdin).Decode(&request))
	acc := address.NewBech32Codec("terra")
	registry, err := types.NewInterfaceRegistryWithOptions(types.InterfaceRegistryOptions{
		ProtoFiles:     proto.HybridResolver,
		SigningOptions: txsigning.Options{AddressCodec: acc, ValidatorAddressCodec: address.NewBech32Codec("terravaloper")},
	})
	check(err)
	std.RegisterInterfaces(registry)
	bank.RegisterInterfaces(registry)
	staking.RegisterInterfaces(registry)
	gov.RegisterInterfaces(registry)
	cfg := tx.NewTxConfig(codec.NewProtoCodec(registry), []signing.SignMode{signing.SignMode_SIGN_MODE_DIRECT})
	decoded, err := cfg.TxDecoder()(request.TxBytes)
	check(err)
	transaction := decoded.(auth.SigVerifiableTx)
	signers, err := transaction.GetSigners()
	check(err)
	sigs, err := transaction.GetSignaturesV2()
	check(err)
	if len(sigs) != 1 || len(signers) != 1 || len(decoded.GetMsgs()) != 1 {
		panic("expected one message and signer")
	}
	sig := sigs[0]
	key := sig.PubKey
	switch key.(type) {
	case *mldsa65.PubKey, *secp256k1.PubKey:
	default:
		panic("unsupported account algorithm")
	}
	if !bytes.Equal(key.Address(), signers[0]) {
		panic("wrong account address")
	}
	data := sig.Data.(*signing.SingleSignatureData)
	if data.SignMode != signing.SignMode_SIGN_MODE_DIRECT {
		panic("expected direct mode")
	}
	signer, err := acc.BytesToString(signers[0])
	check(err)
	info := txsigning.SignerData{ChainID: os.Args[1], AccountNumber: number, Sequence: sig.Sequence, Address: signer}
	verify := func() error {
		return auth.VerifySignature(context.Background(), key, info, data, cfg.SignModeHandler(), decoded.(auth.V2AdaptableTx).GetSigningTxData())
	}
	check(verify())
	info.ChainID += "-other"
	if verify() == nil {
		panic("accepted wrong chain ID")
	}
	fmt.Printf("SDK verified %T using %s for %s (sequence %d)\n", decoded.GetMsgs()[0], key.Type(), signer, sig.Sequence)
}
