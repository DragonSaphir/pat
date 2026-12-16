package api

import "testing"

func TestNormalizeContact(t *testing.T) {
	tests := []struct {
		input AddressBookContact
		want  AddressBookContact
		ok    bool
	}{
		{AddressBookContact{Callsign: " oe3abc ", Name: " Max Muster "}, AddressBookContact{Callsign: "OE3ABC", Name: "Max Muster"}, true},
		{AddressBookContact{Callsign: "OE3ABC-9", Name: "Max"}, AddressBookContact{Callsign: "OE3ABC-9", Name: "Max"}, true},
		{AddressBookContact{Callsign: "OE3ABC,OE3DEF", Name: "Max"}, AddressBookContact{}, false},
		{AddressBookContact{Callsign: "OE3ABC", Name: ""}, AddressBookContact{}, false},
	}
	for _, tt := range tests {
		got, ok := normalizeContact(tt.input)
		if ok != tt.ok {
			t.Errorf("normalizeContact(%q) ok = %v, want %v", tt.input.Callsign, ok, tt.ok)
		}
		if tt.ok && got != tt.want {
			t.Errorf("normalizeContact(%q) = %#v, want %#v", tt.input.Callsign, got, tt.want)
		}
	}
}
