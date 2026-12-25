package api

import (
	"encoding/csv"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/la5nta/pat/internal/directories"
	"github.com/la5nta/wl2k-go/fbb"
)

const maxInquiryCatalogBytes = 2 << 20

var (
	inquiryCatalogMu sync.Mutex
	inquiryToken     = regexp.MustCompile(`^[A-Z0-9][A-Z0-9_./-]{0,79}$`)
	inquiryColumns   = regexp.MustCompile(`\s+`)
)

type inquiryEntry struct {
	Category    string `json:"category"`
	ID          string `json:"id"`
	Description string `json:"description"`
	Size        int    `json:"size,omitempty"`
}

type inquiryCatalog struct {
	Entries   []inquiryEntry `json:"entries"`
	Updated   time.Time      `json:"updated"`
	MessageID string         `json:"message_id,omitempty"`
}

// Winlink's LIST response has category and inquiry ID as its first two
// columns. Accept delimited or whitespace-aligned text (including exported
// catalog files) and optional description and size columns.
func parseInquiryCatalog(data string) []inquiryEntry {
	if len(data) > maxInquiryCatalogBytes {
		return nil
	}
	entries := make([]inquiryEntry, 0)
	seen := make(map[string]bool)
	for _, line := range strings.Split(strings.TrimPrefix(data, "\ufeff"), "\n") {
		line = strings.TrimSpace(line)
		if line == "" {
			continue
		}
		columns := inquiryCatalogColumns(line)
		if len(columns) < 2 {
			continue
		}
		category, id := columns[0], columns[1]
		if !inquiryToken.MatchString(category) || !inquiryToken.MatchString(id) || category == "CATEGORY" || id == "INQUIRY" || id == "ID" || id == "CODE" {
			continue
		}
		// Column headers and separator lines are not inquiries.
		if _, err := strconv.Atoi(id); err == nil {
			continue
		}
		entry := inquiryEntry{Category: category, ID: id}
		fields := columns[2:]
		if len(fields) > 0 {
			if size, err := strconv.Atoi(fields[len(fields)-1]); err == nil && size >= 0 {
				entry.Size = size
				fields = fields[:len(fields)-1]
			} else if size, err := strconv.Atoi(fields[0]); err == nil && size >= 0 {
				entry.Size = size
				fields = fields[1:]
			}
		}
		entry.Description = strings.Join(fields, " ")
		key := category + "\x00" + id
		if !seen[key] {
			seen[key] = true
			entries = append(entries, entry)
		}
	}
	sort.Slice(entries, func(i, j int) bool {
		if entries[i].Category != entries[j].Category {
			return entries[i].Category < entries[j].Category
		}
		return entries[i].ID < entries[j].ID
	})
	return entries
}

func inquiryCatalogColumns(line string) []string {
	for _, separator := range []rune{'\t', '|', ';', ','} {
		if !strings.ContainsRune(line, separator) {
			continue
		}
		r := csv.NewReader(strings.NewReader(line))
		r.Comma = separator
		r.TrimLeadingSpace = true
		fields, err := r.Read()
		if err != nil || len(fields) < 2 {
			continue
		}
		for i := range fields {
			fields[i] = strings.TrimSpace(fields[i])
		}
		// A separator in a whitespace-aligned description does not make
		// the entire line a delimited record.
		if inquiryToken.MatchString(fields[0]) && inquiryToken.MatchString(fields[1]) {
			return fields
		}
	}
	return inquiryColumns.Split(line, -1)
}

func isInquiryListMessage(msg *fbb.Message) bool {
	from := strings.ToUpper(msg.From().Addr)
	from = strings.TrimSuffix(from, "@WINLINK.ORG")
	if from != "SERVICE" && from != "SYSTEM" && from != "INQUIRY" {
		return false
	}
	subject := strings.ToUpper(strings.TrimSpace(msg.Subject()))
	subject = strings.TrimSpace(strings.TrimPrefix(subject, "//WL2K"))
	subject = strings.Join(strings.Fields(strings.NewReplacer(":", " ", "-", " ", "_", " ").Replace(subject)), " ")
	switch subject {
	case "INQUIRY LIST", "INQUIRY CATALOG", "INQUIRY CATALOG LIST", "CATALOG LIST", "WINLINK CATALOG", "WINLINK CATALOG LIST", "WINLINK 2000 CATALOG", "WINLINK 2000 CATALOG LIST", "LIST":
		return true
	}
	return false
}

func readInquiryList(msg *fbb.Message) []inquiryEntry {
	body, _ := msg.Body()
	entries := parseInquiryCatalog(body)
	for _, file := range msg.Files() {
		if len(file.Data()) > maxInquiryCatalogBytes {
			continue
		}
		if parsed := parseInquiryCatalog(string(file.Data())); len(parsed) > len(entries) {
			entries = parsed
		}
	}
	return entries
}

func loadInquiryCatalog(path string) (inquiryCatalog, error) {
	catalog := inquiryCatalog{Entries: []inquiryEntry{}}
	data, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		return catalog, nil
	}
	if err != nil {
		return catalog, err
	}
	err = json.Unmarshal(data, &catalog)
	return catalog, err
}

func saveInquiryCatalog(path string, catalog inquiryCatalog) error {
	data, err := json.Marshal(catalog)
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(path), 0700); err != nil {
		return err
	}
	tmp, err := os.CreateTemp(filepath.Dir(path), ".inquiry-catalog-*")
	if err != nil {
		return err
	}
	defer os.Remove(tmp.Name())
	_, err = tmp.Write(data)
	closeErr := tmp.Close()
	if err != nil {
		return err
	}
	if closeErr != nil {
		return closeErr
	}
	return os.Rename(tmp.Name(), path)
}

// Refresh from the newest complete LIST response in the mailbox. Never
// replace an existing catalog with an older message or an incremental update.
func refreshInquiryCatalog(catalog inquiryCatalog, messages []*fbb.Message) inquiryCatalog {
	sort.Sort(sort.Reverse(fbb.ByDate(messages)))
	for _, msg := range messages {
		if !msg.Date().After(catalog.Updated) || msg.MID() == catalog.MessageID || !isInquiryListMessage(msg) {
			continue
		}
		if entries := readInquiryList(msg); len(entries) > 0 {
			return inquiryCatalog{Entries: entries, Updated: msg.Date().UTC(), MessageID: msg.MID()}
		}
	}
	return catalog
}

func (h Handler) inquiryCatalogHandler(w http.ResponseWriter, r *http.Request) {
	inquiryCatalogMu.Lock()
	defer inquiryCatalogMu.Unlock()
	path := filepath.Join(directories.DataDir(), "inquiry-catalog.json")
	catalog, err := loadInquiryCatalog(path)
	if err != nil {
		http.Error(w, "Unable to read inquiry catalog", http.StatusInternalServerError)
		return
	}
	if r.Method == http.MethodPost {
		inbox, err := h.Mailbox().Inbox()
		if err != nil {
			http.Error(w, "Unable to read inbox", http.StatusInternalServerError)
			return
		}
		archive, err := h.Mailbox().Archive()
		if err != nil {
			http.Error(w, "Unable to read archive", http.StatusInternalServerError)
			return
		}
		updated := refreshInquiryCatalog(catalog, append(inbox, archive...))
		if updated.MessageID != catalog.MessageID {
			if err := saveInquiryCatalog(path, updated); err != nil {
				http.Error(w, "Unable to save inquiry catalog", http.StatusInternalServerError)
				return
			}
			catalog = updated
		}
	}
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(catalog)
}

// Allow an official catalog text file to be imported manually, useful when
// the service reply is forwarded or uses an unrecognized subject.
func (h Handler) inquiryCatalogImportHandler(w http.ResponseWriter, r *http.Request) {
	data, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxInquiryCatalogBytes))
	if err != nil {
		http.Error(w, "Unable to read catalog (maximum 2 MB)", http.StatusBadRequest)
		return
	}
	entries := parseInquiryCatalog(string(data))
	if len(entries) == 0 {
		http.Error(w, "No catalog entries found. Expected category and inquiry ID columns.", http.StatusBadRequest)
		return
	}
	catalog := inquiryCatalog{Entries: entries, Updated: time.Now().UTC()}
	inquiryCatalogMu.Lock()
	defer inquiryCatalogMu.Unlock()
	if err := saveInquiryCatalog(filepath.Join(directories.DataDir(), "inquiry-catalog.json"), catalog); err != nil {
		http.Error(w, "Unable to save inquiry catalog", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(catalog)
}
