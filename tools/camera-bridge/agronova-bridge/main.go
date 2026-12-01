// agronova-bridge sits between the internet tunnel and go2rtc on the camera laptop.
//
//   - Every request is passed through to go2rtc (video pages, WebSocket, WebRTC).
//   - /ptz/status and /ptz/move let Mission Control pan and tilt the camera over
//     ONVIF, using the same Camera Account that is in go2rtc.yaml. The login never
//     leaves this laptop.
//
// Build for Windows: GOOS=windows GOARCH=amd64 go build -ldflags "-s -w" -o agronova-bridge.exe
package main

import (
	"crypto/rand"
	"crypto/sha1"
	"encoding/base64"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"net/http/httputil"
	"net/url"
	"os"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"
)

func main() {
	listen := flag.String("listen", ":1990", "address to serve on (the tunnel points here)")
	upstream := flag.String("go2rtc", "http://127.0.0.1:1984", "go2rtc address")
	config := flag.String("config", "go2rtc.yaml", "go2rtc config with the camera rtsp:// line")
	onvifPort := flag.Int("onvif-port", 2020, "camera ONVIF port (Tapo: 2020)")
	flag.Parse()

	target, err := url.Parse(*upstream)
	if err != nil {
		log.Fatalf("bad -go2rtc address: %v", err)
	}
	cam, err := cameraFromConfig(*config, *onvifPort)
	if err != nil {
		log.Printf("Pan/tilt off: %v", err)
	} else {
		log.Printf("Pan/tilt: camera %s (ONVIF port %d)", cam.host, *onvifPort)
	}

	proxy := httputil.NewSingleHostReverseProxy(target)
	proxy.FlushInterval = -1 // keep MJPEG and other streams live
	proxy.ErrorHandler = func(w http.ResponseWriter, r *http.Request, err error) {
		http.Error(w, "Camera program (go2rtc) is not running on the laptop.", http.StatusBadGateway)
	}

	mux := http.NewServeMux()
	mux.HandleFunc("/ptz/status", func(w http.ResponseWriter, r *http.Request) {
		cors(w)
		if cam == nil {
			writeJSON(w, map[string]any{"ok": true, "ptz": false, "msg": "no camera login in go2rtc.yaml"})
			return
		}
		if err := cam.prepare(); err != nil {
			writeJSON(w, map[string]any{"ok": true, "ptz": false, "msg": err.Error()})
			return
		}
		writeJSON(w, map[string]any{"ok": true, "ptz": true})
	})
	mux.HandleFunc("/ptz/move", func(w http.ResponseWriter, r *http.Request) {
		cors(w)
		if r.Method == http.MethodOptions {
			return
		}
		if r.Method != http.MethodPost {
			http.Error(w, "use POST", http.StatusMethodNotAllowed)
			return
		}
		if cam == nil {
			writeJSON(w, map[string]any{"ok": false, "msg": "pan/tilt is off: no camera login"})
			return
		}
		x, y, ok := direction(r.URL.Query().Get("dir"))
		if !ok {
			http.Error(w, "dir must be up, down, left, right or stop", http.StatusBadRequest)
			return
		}
		step := 0.1
		if s, err := strconv.ParseFloat(r.URL.Query().Get("step"), 64); err == nil && s > 0 && s <= 0.5 {
			step = s
		}
		if err := cam.move(x*step, y*step); err != nil {
			log.Printf("Pan/tilt: %v", err)
			writeJSON(w, map[string]any{"ok": false, "msg": err.Error()})
			return
		}
		writeJSON(w, map[string]any{"ok": true})
	})
	mux.Handle("/", proxy)

	log.Printf("AgroNova bridge on %s -> go2rtc %s", *listen, target)
	log.Fatal(http.ListenAndServe(*listen, mux))
}

func cors(w http.ResponseWriter) {
	w.Header().Set("Access-Control-Allow-Origin", "*")
	w.Header().Set("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
	w.Header().Set("Cache-Control", "no-store")
}

func writeJSON(w http.ResponseWriter, v any) {
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(v)
}

func direction(dir string) (x, y float64, ok bool) {
	switch dir {
	case "left":
		return -1, 0, true
	case "right":
		return 1, 0, true
	case "up":
		return 0, 1, true
	case "down":
		return 0, -1, true
	case "stop":
		return 0, 0, true
	}
	return 0, 0, false
}

var rtspLine = regexp.MustCompile(`rtsp://[^\s"']+`)

// cameraFromConfig reads the first rtsp:// line that is not a comment.
func cameraFromConfig(path string, port int) (*camera, error) {
	data, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	for _, line := range strings.Split(string(data), "\n") {
		trimmed := strings.TrimSpace(line)
		if strings.HasPrefix(trimmed, "#") {
			continue
		}
		raw := rtspLine.FindString(trimmed)
		if raw == "" {
			continue
		}
		u, err := url.Parse(raw)
		if err != nil || u.User == nil {
			return nil, errors.New("the rtsp:// line has no camera login")
		}
		pass, _ := u.User.Password()
		if u.User.Username() == "CAMERA_USER" {
			return nil, errors.New("camera login not filled in yet")
		}
		return &camera{
			host:   u.Hostname(),
			user:   u.User.Username(),
			pass:   pass,
			device: fmt.Sprintf("http://%s/onvif/device_service", net.JoinHostPort(u.Hostname(), strconv.Itoa(port))),
			client: &http.Client{Timeout: 6 * time.Second},
		}, nil
	}
	return nil, errors.New("no rtsp:// line found")
}

type camera struct {
	host, user, pass, device string
	client                   *http.Client

	mu       sync.Mutex
	ready    bool
	ptzURL   string
	profile  string
	offset   time.Duration // camera clock minus laptop clock
	mode     string        // "relative" or "continuous", once one has worked
	failedAt time.Time
}

func (c *camera) prepare() error {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.prepareLocked()
}

func (c *camera) prepareLocked() error {
	if c.ready {
		return nil
	}
	if time.Since(c.failedAt) < 5*time.Second {
		return errors.New("camera did not answer on ONVIF, retrying soon")
	}
	err := c.discover()
	if err != nil {
		c.failedAt = time.Now()
		return err
	}
	c.ready = true
	return nil
}

func (c *camera) discover() error {
	// The camera clock decides whether the login is fresh, so line up with it first.
	if body, err := c.call(c.device, `<tds:GetSystemDateAndTime/>`, false); err == nil {
		if t, ok := parseUTC(body); ok {
			c.offset = time.Until(t)
		}
	}
	c.ptzURL = c.device
	mediaURL := c.device
	body, err := c.call(c.device, `<tds:GetCapabilities><tds:Category>All</tds:Category></tds:GetCapabilities>`, true)
	if err != nil {
		return fmt.Errorf("camera ONVIF login failed: %w", err)
	}
	if m := xaddr("PTZ", body); m != "" {
		c.ptzURL = m
	} else if !strings.Contains(body, "PTZ") {
		return errors.New("this camera does not report pan/tilt over ONVIF")
	}
	if m := xaddr("Media", body); m != "" {
		mediaURL = m
	}
	body, err = c.call(mediaURL, `<trt:GetProfiles/>`, true)
	if err != nil {
		return fmt.Errorf("could not read camera profiles: %w", err)
	}
	c.profile = "profile_1"
	if m := regexp.MustCompile(`Profiles[^>]*token="([^"]+)"`).FindStringSubmatch(body); m != nil {
		c.profile = m[1]
	}
	return nil
}

func (c *camera) move(x, y float64) error {
	c.mu.Lock()
	defer c.mu.Unlock()
	if err := c.prepareLocked(); err != nil {
		return err
	}
	if x == 0 && y == 0 {
		_, err := c.call(c.ptzURL, fmt.Sprintf(`<tptz:Stop><tptz:ProfileToken>%s</tptz:ProfileToken><tptz:PanTilt>true</tptz:PanTilt></tptz:Stop>`, xmlEscape(c.profile)), true)
		return err
	}
	if c.mode != "continuous" {
		err := c.relative(x, y)
		if err == nil {
			c.mode = "relative"
			return nil
		}
		if c.mode == "relative" {
			c.ready = false // look the camera up again next time
			return err
		}
	}
	if err := c.continuous(x, y); err != nil {
		c.ready = false
		return err
	}
	c.mode = "continuous"
	return nil
}

func (c *camera) relative(x, y float64) error {
	_, err := c.call(c.ptzURL, fmt.Sprintf(
		`<tptz:RelativeMove><tptz:ProfileToken>%s</tptz:ProfileToken><tptz:Translation><tt:PanTilt x="%.3f" y="%.3f"/></tptz:Translation></tptz:RelativeMove>`,
		xmlEscape(c.profile), x, y), true)
	return err
}

// continuous turns for a short moment and stops, for cameras without RelativeMove.
func (c *camera) continuous(x, y float64) error {
	sx, sy := sign(x)*0.5, sign(y)*0.5
	if _, err := c.call(c.ptzURL, fmt.Sprintf(
		`<tptz:ContinuousMove><tptz:ProfileToken>%s</tptz:ProfileToken><tptz:Velocity><tt:PanTilt x="%.2f" y="%.2f"/></tptz:Velocity></tptz:ContinuousMove>`,
		xmlEscape(c.profile), sx, sy), true); err != nil {
		return err
	}
	time.Sleep(350 * time.Millisecond)
	_, err := c.call(c.ptzURL, fmt.Sprintf(`<tptz:Stop><tptz:ProfileToken>%s</tptz:ProfileToken><tptz:PanTilt>true</tptz:PanTilt></tptz:Stop>`, xmlEscape(c.profile)), true)
	return err
}

func sign(v float64) float64 {
	switch {
	case v > 0:
		return 1
	case v < 0:
		return -1
	}
	return 0
}

const envelope = `<?xml version="1.0" encoding="UTF-8"?>` +
	`<s:Envelope xmlns:s="http://www.w3.org/2003/05/soap-envelope" xmlns:tds="http://www.onvif.org/ver10/device/wsdl" xmlns:trt="http://www.onvif.org/ver10/media/wsdl" xmlns:tptz="http://www.onvif.org/ver20/ptz/wsdl" xmlns:tt="http://www.onvif.org/ver10/schema">` +
	`<s:Header>%s</s:Header><s:Body>%s</s:Body></s:Envelope>`

func (c *camera) call(endpoint, body string, auth bool) (string, error) {
	header := ""
	if auth {
		header = c.security()
	}
	req, err := http.NewRequest(http.MethodPost, endpoint, strings.NewReader(fmt.Sprintf(envelope, header, body)))
	if err != nil {
		return "", err
	}
	req.Header.Set("Content-Type", "application/soap+xml; charset=utf-8")
	resp, err := c.client.Do(req)
	if err != nil {
		return "", fmt.Errorf("camera not reachable at %s: %w", c.host, err)
	}
	defer resp.Body.Close()
	data, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	text := string(data)
	if resp.StatusCode != http.StatusOK || strings.Contains(text, ":Fault>") {
		reason := regexp.MustCompile(`<[^>]*Text[^>]*>([^<]+)<`).FindStringSubmatch(text)
		if reason != nil {
			return text, fmt.Errorf("camera said: %s", strings.TrimSpace(reason[1]))
		}
		return text, fmt.Errorf("camera answered HTTP %d", resp.StatusCode)
	}
	return text, nil
}

// security builds a WS-Security UsernameToken with a password digest:
// Base64(SHA1(nonce + created + password)).
func (c *camera) security() string {
	nonce := make([]byte, 16)
	_, _ = rand.Read(nonce)
	created := time.Now().Add(c.offset).UTC().Format("2006-01-02T15:04:05.000Z")
	sum := sha1.Sum(append(append(append([]byte{}, nonce...), created...), c.pass...))
	return `<Security s:mustUnderstand="1" xmlns="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-secext-1.0.xsd"><UsernameToken>` +
		`<Username>` + xmlEscape(c.user) + `</Username>` +
		`<Password Type="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-username-token-profile-1.0#PasswordDigest">` + base64.StdEncoding.EncodeToString(sum[:]) + `</Password>` +
		`<Nonce EncodingType="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-soap-message-security-1.0#Base64Binary">` + base64.StdEncoding.EncodeToString(nonce) + `</Nonce>` +
		`<Created xmlns="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-utility-1.0.xsd">` + created + `</Created>` +
		`</UsernameToken></Security>`
}

func xaddr(service, body string) string {
	re := regexp.MustCompile(`<[A-Za-z0-9]*:?` + service + `>\s*<[A-Za-z0-9]*:?XAddr>([^<]+)<`)
	if m := re.FindStringSubmatch(body); m != nil {
		return strings.TrimSpace(m[1])
	}
	return ""
}

func parseUTC(body string) (time.Time, bool) {
	start := strings.Index(body, "UTCDateTime")
	if start < 0 {
		return time.Time{}, false
	}
	block := body[start:]
	get := func(name string) (int, bool) {
		m := regexp.MustCompile(`<[A-Za-z0-9]*:?` + name + `>(\d+)<`).FindStringSubmatch(block)
		if m == nil {
			return 0, false
		}
		v, err := strconv.Atoi(m[1])
		return v, err == nil
	}
	parts := make([]int, 0, 6)
	for _, name := range []string{"Year", "Month", "Day", "Hour", "Minute", "Second"} {
		v, ok := get(name)
		if !ok {
			return time.Time{}, false
		}
		parts = append(parts, v)
	}
	return time.Date(parts[0], time.Month(parts[1]), parts[2], parts[3], parts[4], parts[5], 0, time.UTC), true
}

func xmlEscape(s string) string {
	return strings.NewReplacer("&", "&amp;", "<", "&lt;", ">", "&gt;", `"`, "&quot;", "'", "&apos;").Replace(s)
}
