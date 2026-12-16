package api

import (
	"crypto/rand"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"

	"github.com/gorilla/mux"
	"github.com/la5nta/pat/internal/directories"
)

// AddressBookContact is a saved Winlink recipient.
type AddressBookContact struct {
	Callsign string `json:"callsign"`
	Name     string `json:"name"`
	ID       string `json:"id"`
}

var (
	addressBookMu   sync.Mutex
	callsignPattern = regexp.MustCompile(`^[A-Z0-9]{1,10}(?:-[0-9]{1,2})?$`)
)

type addressBookStore struct {
	dir string
}

func (s addressBookStore) contactsPath() string {
	return filepath.Join(s.dir, "addressbook.json")
}

func (s addressBookStore) loadContacts() ([]AddressBookContact, error) {
	data, err := os.ReadFile(s.contactsPath())
	if errors.Is(err, os.ErrNotExist) {
		return []AddressBookContact{}, nil
	}
	if err != nil {
		return nil, err
	}
	var contacts []AddressBookContact
	if err := json.Unmarshal(data, &contacts); err != nil {
		return nil, err
	}
	if contacts == nil {
		contacts = []AddressBookContact{}
	}
	// Old address books contain only callsign and name. Derive a stable
	// legacy ID until the next contact write persists it.
	for i := range contacts {
		if contacts[i].ID == "" {
			contacts[i].ID = "legacy:" + contacts[i].Callsign
		}
	}
	sort.Slice(contacts, func(i, j int) bool {
		return contacts[i].Callsign < contacts[j].Callsign
	})
	return contacts, nil
}

func saveAddressBookJSON(path string, value any) error {
	data, err := json.MarshalIndent(value, "", "  ")
	if err != nil {
		return err
	}
	data = append(data, '\n')
	temp, err := os.CreateTemp(filepath.Dir(path), ".addressbook-*.tmp")
	if err != nil {
		return err
	}
	defer os.Remove(temp.Name())
	defer temp.Close()
	if err := temp.Chmod(0o600); err != nil {
		return err
	}
	if _, err := temp.Write(data); err != nil {
		return err
	}
	if err := temp.Close(); err != nil {
		return err
	}
	return os.Rename(temp.Name(), path)
}

func normalizeContact(contact AddressBookContact) (AddressBookContact, bool) {
	contact.Callsign = strings.ToUpper(strings.TrimSpace(contact.Callsign))
	contact.Name = strings.TrimSpace(contact.Name)
	return contact, callsignPattern.MatchString(contact.Callsign) && len(contact.Name) > 0 && len(contact.Name) <= 200
}

func (h Handler) addressBookHandler(w http.ResponseWriter, r *http.Request) {
	addressBookStore{dir: directories.DataDir()}.contactsHandler(w, r)
}

func (h Handler) addressBookContactHandler(w http.ResponseWriter, r *http.Request) {
	addressBookStore{dir: directories.DataDir()}.contactHandler(w, r)
}

func (s addressBookStore) contactsHandler(w http.ResponseWriter, r *http.Request) {
	addressBookMu.Lock()
	defer addressBookMu.Unlock()

	contacts, err := s.loadContacts()
	if err != nil {
		http.Error(w, "Unable to read address book", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	if r.Method == http.MethodGet {
		_ = json.NewEncoder(w).Encode(contacts)
		return
	}

	var contact AddressBookContact
	if err := json.NewDecoder(io.LimitReader(r.Body, 4096)).Decode(&contact); err != nil {
		http.Error(w, "Invalid contact data", http.StatusBadRequest)
		return
	}
	normalized, ok := normalizeContact(contact)
	if !ok {
		http.Error(w, "Enter a valid callsign and name", http.StatusBadRequest)
		return
	}
	for _, existing := range contacts {
		if existing.Callsign == normalized.Callsign {
			http.Error(w, "Callsign already exists", http.StatusConflict)
			return
		}
	}
	// Do not accept client-supplied identity for a new contact.
	normalized.ID = rand.Text()
	contacts = append(contacts, normalized)
	if err := saveAddressBookJSON(s.contactsPath(), contacts); err != nil {
		http.Error(w, "Unable to save address book", http.StatusInternalServerError)
		return
	}
	w.WriteHeader(http.StatusCreated)
	_ = json.NewEncoder(w).Encode(normalized)
}

func (s addressBookStore) contactHandler(w http.ResponseWriter, r *http.Request) {
	addressBookMu.Lock()
	defer addressBookMu.Unlock()

	contacts, err := s.loadContacts()
	if err != nil {
		http.Error(w, "Unable to read address book", http.StatusInternalServerError)
		return
	}

	key := strings.ToUpper(mux.Vars(r)["callsign"])
	index := -1
	for i, contact := range contacts {
		if contact.Callsign == key {
			index = i
			break
		}
	}
	if index == -1 {
		http.Error(w, "Contact not found", http.StatusNotFound)
		return
	}

	switch r.Method {
	case http.MethodDelete:
		contacts = append(contacts[:index], contacts[index+1:]...)
	case http.MethodPut:
		var contact AddressBookContact
		if err := json.NewDecoder(io.LimitReader(r.Body, 4096)).Decode(&contact); err != nil {
			http.Error(w, "Invalid contact data", http.StatusBadRequest)
			return
		}
		normalized, ok := normalizeContact(contact)
		if !ok {
			http.Error(w, "Enter a valid callsign and name", http.StatusBadRequest)
			return
		}
		for i, existing := range contacts {
			if i != index && existing.Callsign == normalized.Callsign {
				http.Error(w, "Callsign already exists", http.StatusConflict)
				return
			}
		}
		// Preserve membership even when the callsign is edited.
		normalized.ID = contacts[index].ID
		contacts[index] = normalized
	}
	if err := saveAddressBookJSON(s.contactsPath(), contacts); err != nil {
		http.Error(w, "Unable to save address book", http.StatusInternalServerError)
		return
	}
	if r.Method == http.MethodDelete {
		w.WriteHeader(http.StatusNoContent)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(contacts[index])
}
