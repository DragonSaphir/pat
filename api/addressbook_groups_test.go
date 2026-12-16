package api

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"

	"github.com/gorilla/mux"
)

func TestAddressBookGroupsLifecycle(t *testing.T) {
	store := addressBookStore{dir: t.TempDir()}
	// A real 1.1.0.2 address book has no contact IDs.
	if err := os.WriteFile(store.contactsPath(), []byte(`[
		{"callsign":"OE3ABC","name":"Alice"},
		{"callsign":"OE3DEF","name":"Bob"}
	]`), 0o600); err != nil {
		t.Fatal(err)
	}
	router := mux.NewRouter()
	router.HandleFunc("/contacts", store.contactsHandler).Methods("GET", "POST")
	router.HandleFunc("/contacts/{callsign}", store.contactHandler).Methods("PUT", "DELETE")
	router.HandleFunc("/groups", store.groupsHandler).Methods("GET", "POST")
	router.HandleFunc("/groups/{id}", store.groupsHandler).Methods("GET", "PUT", "DELETE")

	request := func(method, path, body string, status int, dest any) {
		t.Helper()
		w := httptest.NewRecorder()
		router.ServeHTTP(w, httptest.NewRequest(method, path, strings.NewReader(body)))
		if w.Code != status {
			t.Fatalf("%s %s: got status %d, want %d: %s", method, path, w.Code, status, w.Body)
		}
		if dest != nil {
			if err := json.Unmarshal(w.Body.Bytes(), dest); err != nil {
				t.Fatal(err)
			}
		}
	}

	var contacts []AddressBookContact
	request(http.MethodGet, "/contacts", "", http.StatusOK, &contacts)
	if len(contacts) != 2 || contacts[0].ID == "" || contacts[0].ID == contacts[1].ID {
		t.Fatalf("invalid legacy contacts: %+v", contacts)
	}
	var groups []addressBookGroupView
	request(http.MethodGet, "/groups", "", http.StatusOK, &groups)
	if groups == nil || len(groups) != 0 {
		t.Fatalf("expected empty group array: %+v", groups)
	}

	var group addressBookGroupView
	request(http.MethodPost, "/groups", `{"name":" Team "}`, http.StatusCreated, &group)
	if group.ID == "" || group.Name != "Team" || len(group.Callsigns) != 0 {
		t.Fatalf("invalid empty group: %+v", group)
	}
	groupPath := "/groups/" + group.ID
	request(http.MethodPost, "/groups", `{"name":"team"}`, http.StatusConflict, nil)
	request(http.MethodPut, groupPath, `{"name":"Team","member_ids":["unknown"]}`, http.StatusBadRequest, nil)

	// A saved group can be edited, including duplicate-free contact selection.
	update, err := json.Marshal(AddressBookGroup{
		Name:      "Funkteam",
		MemberIDs: []string{contacts[0].ID, contacts[1].ID, contacts[0].ID},
	})
	if err != nil {
		t.Fatal(err)
	}
	request(http.MethodPut, groupPath, string(update), http.StatusOK, &group)
	if groupPath != "/groups/"+group.ID || group.Name != "Funkteam" || strings.Join(group.Callsigns, ", ") != "OE3ABC, OE3DEF" {
		t.Fatalf("unexpected updated group: %+v", group)
	}

	// Changing a callsign retains membership. A deleted contact is not sent to,
	// even if someone subsequently creates a new contact with the same callsign.
	request(http.MethodPut, "/contacts/OE3ABC", `{"callsign":"OE3XYZ","name":"Alice"}`, http.StatusOK, nil)
	request(http.MethodGet, groupPath, "", http.StatusOK, &group)
	if strings.Join(group.Callsigns, ", ") != "OE3DEF, OE3XYZ" {
		t.Fatalf("renamed member not resolved: %+v", group)
	}
	request(http.MethodDelete, "/contacts/OE3DEF", "", http.StatusNoContent, nil)
	request(http.MethodPost, "/contacts", `{"callsign":"OE3DEF","name":"New Contact","id":"legacy:OE3DEF"}`, http.StatusCreated, nil)
	request(http.MethodGet, "/groups", "", http.StatusOK, &groups)
	if len(groups) != 1 || strings.Join(groups[0].Callsigns, ", ") != "OE3XYZ" {
		t.Fatalf("deleted member unexpectedly included: %+v", groups)
	}

	// Data is read from disk on every request; deleting a group leaves contacts.
	request(http.MethodDelete, groupPath, "", http.StatusNoContent, nil)
	request(http.MethodGet, groupPath, "", http.StatusNotFound, nil)
	request(http.MethodGet, "/groups", "", http.StatusOK, &groups)
	request(http.MethodGet, "/contacts", "", http.StatusOK, &contacts)
	if len(groups) != 0 || len(contacts) != 2 {
		t.Fatalf("unexpected data after group delete: %+v %+v", groups, contacts)
	}
}
