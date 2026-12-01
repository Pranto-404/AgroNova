package main

import (
	"crypto/sha1"
	"encoding/base64"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"testing"
	"time"
)

// fakeCamera answers like a Tapo C200 on ONVIF and checks the password digest.
func fakeCamera(t *testing.T, user, pass string, relativeOK bool, calls *[]string) *httptest.Server {
	var srv *httptest.Server
	srv = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		data, _ := io.ReadAll(r.Body)
		body := string(data)
		op := regexp.MustCompile(`<s:Body><[a-z]+:([A-Za-z]+)`).FindStringSubmatch(body)[1]
		*calls = append(*calls, op)
		if op != "GetSystemDateAndTime" {
			u := regexp.MustCompile(`<Username>([^<]*)<`).FindStringSubmatch(body)
			d := regexp.MustCompile(`#PasswordDigest">([^<]*)<`).FindStringSubmatch(body)
			n := regexp.MustCompile(`#Base64Binary">([^<]*)<`).FindStringSubmatch(body)
			c := regexp.MustCompile(`utility-1.0.xsd">([^<]*)<`).FindStringSubmatch(body)
			nonce, _ := base64.StdEncoding.DecodeString(n[1])
			sum := sha1.Sum(append(append(nonce, c[1]...), pass...))
			if u[1] != user || d[1] != base64.StdEncoding.EncodeToString(sum[:]) {
				w.WriteHeader(400)
				io.WriteString(w, `<s:Envelope><s:Body><s:Fault><s:Reason><s:Text xml:lang="en">Sender not Authorized</s:Text></s:Reason></s:Fault></s:Body></s:Envelope>`)
				return
			}
			created, _ := time.Parse("2006-01-02T15:04:05.000Z", c[1])
			if d := time.Since(created); d > 10*time.Second || d < -10*time.Second {
				t.Errorf("Created %s is far from the camera clock", c[1])
			}
		}
		switch op {
		case "GetSystemDateAndTime":
			now := time.Now().UTC()
			io.WriteString(w, `<s:Envelope><s:Body><tds:GetSystemDateAndTimeResponse><tds:SystemDateAndTime><tt:UTCDateTime><tt:Time><tt:Hour>`+itoa(now.Hour())+`</tt:Hour><tt:Minute>`+itoa(now.Minute())+`</tt:Minute><tt:Second>`+itoa(now.Second())+`</tt:Second></tt:Time><tt:Date><tt:Year>`+itoa(now.Year())+`</tt:Year><tt:Month>`+itoa(int(now.Month()))+`</tt:Month><tt:Day>`+itoa(now.Day())+`</tt:Day></tt:Date></tt:UTCDateTime></tds:SystemDateAndTime></tds:GetSystemDateAndTimeResponse></s:Body></s:Envelope>`)
		case "GetCapabilities":
			io.WriteString(w, `<s:Envelope><s:Body><tds:GetCapabilitiesResponse><tds:Capabilities><tt:Media><tt:XAddr>`+srv.URL+`/onvif/service</tt:XAddr></tt:Media><tt:PTZ><tt:XAddr>`+srv.URL+`/onvif/service</tt:XAddr></tt:PTZ></tds:Capabilities></tds:GetCapabilitiesResponse></s:Body></s:Envelope>`)
		case "GetProfiles":
			io.WriteString(w, `<s:Envelope><s:Body><trt:GetProfilesResponse><trt:Profiles fixed="true" token="profile_1"><tt:Name>mainStream</tt:Name></trt:Profiles></trt:GetProfilesResponse></s:Body></s:Envelope>`)
		case "RelativeMove":
			if !relativeOK {
				w.WriteHeader(500)
				io.WriteString(w, `<s:Envelope><s:Body><s:Fault><s:Reason><s:Text>Optional Action Not Implemented</s:Text></s:Reason></s:Fault></s:Body></s:Envelope>`)
				return
			}
			if !strings.Contains(body, `<tptz:ProfileToken>profile_1<`) || !strings.Contains(body, `x="-0.100"`) {
				t.Errorf("bad RelativeMove body: %s", body)
			}
			io.WriteString(w, `<s:Envelope><s:Body><tptz:RelativeMoveResponse/></s:Body></s:Envelope>`)
		default:
			io.WriteString(w, `<s:Envelope><s:Body/></s:Envelope>`)
		}
	}))
	return srv
}

func itoa(v int) string { return strconv.Itoa(v) }

func cameraFor(t *testing.T, srv *httptest.Server, user, pass string) *camera {
	dir := t.TempDir()
	host := strings.TrimPrefix(srv.URL, "http://")
	yaml := "streams:\n  agronova:\n    # - rtsp://CAMERA_USER:CAMERA_PASSWORD@1.2.3.4/x\n    - rtsp://" + user + ":" + pass + "@" + host + "/stream2\n"
	path := filepath.Join(dir, "go2rtc.yaml")
	os.WriteFile(path, []byte(yaml), 0o600)
	cam, err := cameraFromConfig(path, 2020)
	if err != nil {
		t.Fatal(err)
	}
	cam.device = srv.URL + "/onvif/device_service"
	return cam
}

func TestRelativeMoveWithEncodedPassword(t *testing.T) {
	var calls []string
	srv := fakeCamera(t, "cam user", "pa?ss@1#", true, &calls)
	defer srv.Close()
	cam := cameraFor(t, srv, "cam%20user", "pa%3Fss%401%23")
	if cam.user != "cam user" || cam.pass != "pa?ss@1#" {
		t.Fatalf("login not decoded: %q %q", cam.user, cam.pass)
	}
	if err := cam.move(-0.1, 0); err != nil {
		t.Fatal(err)
	}
	want := "GetSystemDateAndTime GetCapabilities GetProfiles RelativeMove"
	if got := strings.Join(calls[:4], " "); got != want {
		t.Fatalf("calls %q, want %q", got, want)
	}
}

func TestFallsBackToContinuousMove(t *testing.T) {
	var calls []string
	srv := fakeCamera(t, "u", "p", false, &calls)
	defer srv.Close()
	cam := cameraFor(t, srv, "u", "p")
	if err := cam.move(0.1, 0); err != nil {
		t.Fatal(err)
	}
	if got := strings.Join(calls[3:], " "); got != "RelativeMove ContinuousMove Stop" {
		t.Fatalf("calls %q", got)
	}
	calls = calls[:0]
	if err := cam.move(0.1, 0); err != nil {
		t.Fatal(err)
	}
	if got := strings.Join(calls, " "); got != "ContinuousMove Stop" {
		t.Fatalf("second move calls %q", got)
	}
}

func TestWrongPasswordIsReported(t *testing.T) {
	var calls []string
	srv := fakeCamera(t, "u", "right", true, &calls)
	defer srv.Close()
	cam := cameraFor(t, srv, "u", "wrong")
	err := cam.prepare()
	if err == nil || !strings.Contains(err.Error(), "Sender not Authorized") {
		t.Fatalf("got %v", err)
	}
}

func TestUnfilledConfig(t *testing.T) {
	path := filepath.Join(t.TempDir(), "go2rtc.yaml")
	os.WriteFile(path, []byte("streams:\n  agronova:\n    - rtsp://CAMERA_USER:CAMERA_PASSWORD@192.168.0.111:554/stream2\n"), 0o600)
	if _, err := cameraFromConfig(path, 2020); err == nil {
		t.Fatal("expected an error for the placeholder login")
	}
}
