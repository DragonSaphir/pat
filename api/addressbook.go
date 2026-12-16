package api

import (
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

	"github.com/la5nta/pat/internal/directories"
	"github.com/gorilla/mux"
)

// AddressBookContact is a saved Winlink recipient.
type AddressBookContact struct {
	Callsign string `json:"callsign"`
	Name     string `json:"name"`
}

var (
	addressBookMu sync.Mutex
	callsignPattern = regexp.MustCompile(`^[A-Z0-9]{1,10}(?:-[0-9]{1,2})?$`)
)

func addressBookPath() string {
	return filepath.Join(directories.DataDir(), "addressbook.json")
}

func loadAddressBook() ([]AddressBookContact, error) {
	data, err := os.ReadFile(addressBookPath())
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
	sort.Slice(contacts, func(i, j int) bool {
		return contacts[i].Callsign < contacts[j].Callsign
	})
	return contacts, nil
}

func saveAddressBook(contacts []AddressBookContact) error {
	data, err := json.MarshalIndent(contacts, "", "  ")
	if err != nil {
		return err
	}
	data = append(data, '\n')
	path := addressBookPath()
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
	addressBookMu.Lock()
	defer addressBookMu.Unlock()

	contacts, err := loadAddressBook()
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
	contacts = append(contacts, normalized)
	if err := saveAddressBook(contacts); err != nil {
		http.Error(w, "Unable to save address book", http.StatusInternalServerError)
		return
	}
	w.WriteHeader(http.StatusCreated)
	_ = json.NewEncoder(w).Encode(normalized)
}

func (h Handler) addressBookContactHandler(w http.ResponseWriter, r *http.Request) {
	addressBookMu.Lock()
	defer addressBookMu.Unlock()

	contacts, err := loadAddressBook()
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
		contacts[index] = normalized
	}
	if err := saveAddressBook(contacts); err != nil {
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
