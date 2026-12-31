package codegen

import (
	"testing"

	opendesignerv1 "github.com/bernardoforcillo/opendesigner/gen/opendesigner/v1"
)

func docSaying(book string, texts ...string) *opendesignerv1.Document {
	d := &opendesignerv1.Document{Nodes: map[string]*opendesignerv1.Node{}}
	for i, s := range texts {
		id := string(rune('a' + i))
		d.Nodes[id] = &opendesignerv1.Node{Id: id, Shape: &opendesignerv1.Node_Text{Text: &opendesignerv1.TextNode{Content: s}}}
	}
	if book != "" {
		d.Settings = &opendesignerv1.DocSettings{Book: &opendesignerv1.BookMetadata{Language: book}}
	}
	return d
}

func TestDocumentLanguage(t *testing.T) {
	it := []string{"Carrello", "Indirizzo di spedizione", "Nome sulla carta", "Procedi con il pagamento", "Torna alla home", "Il tuo ordine è in arrivo", "Totale da pagare"}
	for _, c := range []struct {
		name, want string
		d          *opendesignerv1.Document
	}{
		{"italian labels", "it", docSaying("", it...)},
		{"english labels", "en", docSaying("", "Cart", "Proceed to shipping", "Name on the card", "Back to the store", "Your order is on its way", "Total to pay")},
		{"french labels", "fr", docSaying("", "Panier", "Adresse de livraison", "Nom sur la carte", "Retour à la boutique", "Votre commande est en route pour vous", "Total des articles")},
		{"german labels", "de", docSaying("", "Warenkorb", "Zur Kasse", "Name auf der Karte", "Zurück zum Laden", "Ihre Bestellung ist auf dem Weg zu Ihnen", "Summe der Artikel")},
		{"spanish labels", "es", docSaying("", "Carrito", "Dirección de envío", "Nombre en la tarjeta", "Volver a la tienda", "Su pedido está en camino y llega el lunes", "Total por pagar")},
		{"japanese", "ja", docSaying("", "カートを見る", "お支払いへすすむ")},
		{"nothing written", "en", docSaying("")},
		{"placeholder latin", "en", docSaying("", "Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor incididunt ut labore et dolore magna aliqua.")},
		{"the record wins", "fr", docSaying("fre", it...)},
		{"a record that is no tag", "it", docSaying(`x" onload="`, it...)},
	} {
		if got := documentLanguage(c.d); got != c.want {
			t.Errorf("%s: %q, want %q", c.name, got, c.want)
		}
	}
}
