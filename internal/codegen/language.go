package codegen

import (
	"sort"
	"strings"
	"unicode"

	opendesignerv1 "github.com/bernardoforcillo/opendesigner/gen/opendesigner/v1"
)

// THE LANGUAGE A PAGE SAYS IT IS IN: a screen reader picks its voice by it, and a browser offers to translate a page
// that says one language and is written in another. The document's own record of it wins; without one it is the
// language of its texts. The web app has the same (web/src/store/documentLanguage), with more to go by: a book has
// paragraphs, a screen has labels, so here all the texts are read together and fewer small words are enough.

// commonWords are the small words most sentences have; the ones two languages share are in both.
var commonWords = []struct {
	lang  string
	words map[string]bool
}{
	{"en", wordSet("the a and of to in is that it was with for his her they this you your are from not have had on at as by but be or our we")},
	{"it", wordSet("il lo la i gli le un uno una di a da in con su per tra e o ma che è ha non si del della dei delle al alla ai dal dalla nel nella sul sulla sulle sono più come questo anche se tuo tua tuoi")},
	{"fr", wordSet("le la les un une des de du et est dans pour que qui ne pas sur au aux plus avec ce cette se son sa ses il elle en par à mais ou nous vous votre vos")},
	{"de", wordSet("der die das den dem des und ist nicht ein eine einen zu zur zum von mit sich auf für im in es auch als an sie er wie aber oder bei nach ihr ihre")},
	{"es", wordSet("el la los las un una de del y en que por con para es se su sus al lo no más como pero o a ha le sin sobre tu tus")},
	{"pt", wordSet("o a os as um uma de do da dos das e em no na nos que por com para é se ao não mais como mas foi seu sua ou pelo pela")},
}

func wordSet(s string) map[string]bool {
	out := map[string]bool{}
	for _, w := range strings.Fields(s) {
		out[w] = true
	}
	return out
}

// shortTags are the tags the web wants for the booksellers' codes (ISO 639-2) the book record offers.
var shortTags = map[string]string{
	"eng": "en", "ita": "it", "fre": "fr", "fra": "fr", "ger": "de", "deu": "de", "spa": "es", "por": "pt", "jpn": "ja", "chi": "zh", "zho": "zh",
	"dut": "nl", "nld": "nl", "pol": "pl", "rus": "ru", "swe": "sv", "dan": "da", "nor": "no", "fin": "fi", "gre": "el", "ell": "el", "tur": "tr", "ara": "ar", "kor": "ko",
}

// documentLanguage is the value of the lang attribute of what is exported: "en" when nothing says otherwise.
func documentLanguage(d *opendesignerv1.Document) string {
	if said := d.GetSettings().GetBook().GetLanguage(); isLanguageTag(said) {
		if short := shortTags[strings.ToLower(said)]; short != "" {
			return short
		}
		return said
	}
	ids := make([]string, 0, len(d.GetNodes()))
	for id, n := range d.GetNodes() {
		if n.GetText().GetContent() != "" {
			ids = append(ids, id)
		}
	}
	sort.Strings(ids) // the same document always exports the same file
	var b strings.Builder
	for _, id := range ids {
		if b.Len() > 40000 {
			break
		}
		b.WriteString(d.GetNodes()[id].GetText().GetContent())
		b.WriteByte('\n')
	}
	if lang := guessLanguage(b.String()); lang != "" {
		return lang
	}
	return "en"
}

// isLanguageTag keeps anything that is not one out of the attribute.
func isLanguageTag(s string) bool {
	if len(s) < 2 || len(s) > 20 {
		return false
	}
	for _, r := range s {
		if r != '-' && (r > unicode.MaxASCII || !unicode.IsLetter(r) && !unicode.IsDigit(r)) {
			return false
		}
	}
	return true
}

// guessLanguage is the language of a text, or "" when there is too little of it or it is not clear.
func guessLanguage(text string) string {
	letters, kana, han := 0, 0, 0
	for _, r := range text {
		switch {
		case unicode.In(r, unicode.Hiragana, unicode.Katakana):
			kana++
			letters++
		case unicode.Is(unicode.Han, r):
			han++
			letters++
		case unicode.IsLetter(r):
			letters++
		}
	}
	if kana > 5 && kana*5 > letters {
		return "ja"
	}
	if han > 5 && han*5 > letters*3 {
		return "zh"
	}
	if letters < 60 {
		return ""
	}
	words := strings.FieldsFunc(strings.ToLower(text), func(r rune) bool { return !unicode.IsLetter(r) })
	first, second, lang := 0, 0, ""
	for _, c := range commonWords {
		n := 0
		for _, w := range words {
			if c.words[w] {
				n++
			}
		}
		if n > first {
			first, second, lang = n, first, c.lang
		} else if n > second {
			second = n
		}
	}
	if first < 4 || first*100 < len(words)*8 || first*2 < second*3 {
		return ""
	}
	return lang
}
