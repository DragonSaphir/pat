package api

import "testing"

func TestNormalizeContact(t *testing.T) {
	tests := []struct {
		input AddressBookContact
		want  AddressBookContact
		ok    bool
	}{
		{AddressBookContact{" oe3abc ", " Max Muster "}, AddressBookContact{"OE3ABC", "Max Muster"}, true},
		{AddressBookContact{"OE3ABC-9", "Max"}, AddressBookContact{"OE3ABC-9", "Max"}, true},
		{AddressBookContact{"OE3ABC,OE3DEF", "Max"}, AddressBookContact{}, false},
		{AddressBookContact{"OE3ABC", ""}, AddressBookContact{}, false},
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
