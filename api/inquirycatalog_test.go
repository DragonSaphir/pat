package api

import (
	"path/filepath"
	"reflect"
	"testing"
	"time"

	"github.com/la5nta/wl2k-go/fbb"
)

func TestParseInquiryCatalog(t *testing.T) {
	input := "\ufeffCategory Inquiry ID Description Size\r\n" +
		"WL2K_USERS    WL2K_NEARBY    Nearby stations 20000\r\n" +
		"WL2K_USERS\tCMS_STATUS\tCMS status\t2018\r\n" +
		"WL2K_USERS\tCMS_STATUS\tDuplicate\t99\r\n" +
		`WX_ATLANTIC,WCVS.JPG,"Satellite, West Coast",2500` + "\r\n" +
		"WL2K_RMS|PUB_PACKET|2179|Packet gateways\n" +
		"S/PACIFIC_WX;NZSWPACFUT0;Forecast\n" +
		"Thanks for using Winlink\n"
	want := []inquiryEntry{
		{Category: "S/PACIFIC_WX", ID: "NZSWPACFUT0", Description: "Forecast"},
		{Category: "WL2K_RMS", ID: "PUB_PACKET", Description: "Packet gateways", Size: 2179},
		{Category: "WL2K_USERS", ID: "CMS_STATUS", Description: "CMS status", Size: 2018},
		{Category: "WL2K_USERS", ID: "WL2K_NEARBY", Description: "Nearby stations", Size: 20000},
		{Category: "WX_ATLANTIC", ID: "WCVS.JPG", Description: "Satellite, West Coast", Size: 2500},
	}
	if got := parseInquiryCatalog(input); !reflect.DeepEqual(got, want) {
		t.Fatalf("got %#v, want %#v", got, want)
	}
	if got := parseInquiryCatalog("This is not a catalog\n"); len(got) != 0 {
		t.Fatalf("unexpected entries in invalid data: %#v", got)
	}
}

func testInquiryMessage(t *testing.T, from, subject, body string, date time.Time) *fbb.Message {
	t.Helper()
	msg := fbb.NewMessage(fbb.Private, from)
	msg.SetDate(date)
	msg.SetSubject(subject)
	if err := msg.SetBody(body); err != nil {
		t.Fatal(err)
	}
	return msg
}

func TestRefreshInquiryCatalog(t *testing.T) {
	now := time.Date(2026, 12, 24, 12, 0, 0, 0, time.UTC)
	old := testInquiryMessage(t, "SERVICE", "INQUIRY: LIST", "WL2K_USERS CMS_STATUS Old status", now.Add(-time.Hour))
	newest := testInquiryMessage(t, "SERVICE", "INQUIRY: LIST", "Catalog attached", now)
	newest.AddFile(fbb.NewFile("List.txt", []byte("WL2K_USERS CMS_STATUS New status\nWL2K_USERS WL2K_NEARBY Nearby stations\nWL2K_RMS PUB_PACKET Packet gateways")))
	update := testInquiryMessage(t, "SERVICE", "INQUIRY: UPDATE_CAT", "WL2K_USERS CMS_TRAFFIC Traffic", now.Add(time.Hour))
	unrelated := testInquiryMessage(t, "SERVICE", "INQUIRY: WL2K_NEARBY", "WX_ATLANTIC WCVS.JPG Not a catalog", now.Add(time.Hour))
	otherSender := testInquiryMessage(t, "N0CALL", "INQUIRY: LIST", "WX_ATLANTIC WCVS.JPG Not a service response", now.Add(time.Hour))
	catalog := refreshInquiryCatalog(inquiryCatalog{}, []*fbb.Message{old, update, unrelated, newest, otherSender})
	if catalog.MessageID != newest.MID() || len(catalog.Entries) != 3 || catalog.Entries[1].Description != "New status" {
		t.Fatalf("unexpected catalog: %#v", catalog)
	}
	if refreshed := refreshInquiryCatalog(catalog, []*fbb.Message{old, update, unrelated, otherSender}); !reflect.DeepEqual(catalog, refreshed) {
		t.Fatalf("catalog was overwritten: %#v", refreshed)
	}
	path := filepath.Join(t.TempDir(), "inquiry-catalog.json")
	if err := saveInquiryCatalog(path, catalog); err != nil {
		t.Fatal(err)
	}
	got, err := loadInquiryCatalog(path)
	if err != nil || !reflect.DeepEqual(got, catalog) {
		t.Fatalf("load got %#v, %v; want %#v", got, err, catalog)
	}
}
