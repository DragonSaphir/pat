package api

import (
	"crypto/rand"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strings"

	"github.com/gorilla/mux"
	"github.com/la5nta/pat/internal/directories"
)

// AddressBookGroup stores references to contacts, not copies of their callsigns.
type AddressBookGroup struct {
	ID        string   `json:"id"`
	Name      string   `json:"name"`
	MemberIDs []string `json:"member_ids"`
}

type addressBookGroupView struct {
	AddressBookGroup
	Callsigns []string `json:"callsigns"`
}

func (s addressBookStore) groupsPath() string {
	return filepath.Join(s.dir, "addressbook-groups.json")
}

func (s addressBookStore) loadGroups() ([]AddressBookGroup, error) {
	data, err := os.ReadFile(s.groupsPath())
	if errors.Is(err, os.ErrNotExist) {
		return []AddressBookGroup{}, nil
	}
	if err != nil {
		return nil, err
	}
	groups := []AddressBookGroup{}
	if err := json.Unmarshal(data, &groups); err != nil {
		return nil, err
	}
	sort.Slice(groups, func(i, j int) bool {
		return strings.ToLower(groups[i].Name) < strings.ToLower(groups[j].Name)
	})
	return groups, nil
}

// Resolve against the current contact list. Deleted contacts are ignored, and
// callsign changes are picked up automatically. Keep each recipient only once.
func resolveGroup(group AddressBookGroup, contacts []AddressBookContact) addressBookGroupView {
	view := addressBookGroupView{AddressBookGroup: group, Callsigns: []string{}}
	view.MemberIDs = []string{}
	members := make(map[string]bool, len(group.MemberIDs))
	for _, id := range group.MemberIDs {
		members[id] = true
	}
	seen := make(map[string]bool)
	for _, contact := range contacts {
		if members[contact.ID] && !seen[contact.Callsign] {
			view.MemberIDs = append(view.MemberIDs, contact.ID)
			view.Callsigns = append(view.Callsigns, contact.Callsign)
			seen[contact.Callsign] = true
		}
	}
	return view
}

func (h Handler) addressBookGroupsHandler(w http.ResponseWriter, r *http.Request) {
	addressBookStore{dir: directories.DataDir()}.groupsHandler(w, r)
}

func (s addressBookStore) groupsHandler(w http.ResponseWriter, r *http.Request) {
	addressBookMu.Lock()
	defer addressBookMu.Unlock()

	contacts, err := s.loadContacts()
	if err != nil {
		http.Error(w, "Unable to read address book", http.StatusInternalServerError)
		return
	}
	groups, err := s.loadGroups()
	if err != nil {
		http.Error(w, "Unable to read recipient groups", http.StatusInternalServerError)
		return
	}
	// Remove stale references in the response and on the next group write.
	for i := range groups {
		groups[i] = resolveGroup(groups[i], contacts).AddressBookGroup
	}

	id := mux.Vars(r)["id"]
	index := -1
	if id != "" {
		for i, group := range groups {
			if group.ID == id {
				index = i
				break
			}
		}
		if index == -1 {
			http.Error(w, "Group not found", http.StatusNotFound)
			return
		}
	}

	w.Header().Set("Content-Type", "application/json")
	switch r.Method {
	case http.MethodGet:
		if index >= 0 {
			_ = json.NewEncoder(w).Encode(resolveGroup(groups[index], contacts))
			return
		}
		views := make([]addressBookGroupView, 0, len(groups))
		for _, group := range groups {
			views = append(views, resolveGroup(group, contacts))
		}
		_ = json.NewEncoder(w).Encode(views)
		return
	case http.MethodDelete:
		if index < 0 {
			http.Error(w, "Group not found", http.StatusNotFound)
			return
		}
		groups = append(groups[:index], groups[index+1:]...)
		if err := saveAddressBookJSON(s.groupsPath(), groups); err != nil {
			http.Error(w, "Unable to save recipient groups", http.StatusInternalServerError)
			return
		}
		w.WriteHeader(http.StatusNoContent)
		return
	case http.MethodPost, http.MethodPut:
	default:
		w.WriteHeader(http.StatusMethodNotAllowed)
		return
	}

	var group AddressBookGroup
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<20))
	if err := decoder.Decode(&group); err != nil {
		http.Error(w, "Invalid group data", http.StatusBadRequest)
		return
	}
	if err := decoder.Decode(new(any)); err != io.EOF {
		http.Error(w, "Invalid group data", http.StatusBadRequest)
		return
	}
	group.Name = strings.TrimSpace(group.Name)
	if group.Name == "" || len(group.Name) > 200 {
		http.Error(w, "Enter a valid group name", http.StatusBadRequest)
		return
	}
	for i, existing := range groups {
		if i != index && strings.EqualFold(existing.Name, group.Name) {
			http.Error(w, "Group name already exists", http.StatusConflict)
			return
		}
	}

	known := make(map[string]bool, len(contacts))
	for _, contact := range contacts {
		known[contact.ID] = true
	}
	for _, memberID := range group.MemberIDs {
		if !known[memberID] {
			http.Error(w, "Contact no longer exists; reload the group", http.StatusBadRequest)
			return
		}
	}
	group = resolveGroup(group, contacts).AddressBookGroup
	if index >= 0 {
		group.ID = groups[index].ID
		groups[index] = group
	} else {
		group.ID = rand.Text()
		groups = append(groups, group)
	}
	if err := saveAddressBookJSON(s.groupsPath(), groups); err != nil {
		http.Error(w, "Unable to save recipient groups", http.StatusInternalServerError)
		return
	}
	if index < 0 {
		w.WriteHeader(http.StatusCreated)
	}
	_ = json.NewEncoder(w).Encode(resolveGroup(group, contacts))
}
