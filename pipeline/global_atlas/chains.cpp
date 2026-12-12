// Read the *pinned* GeoPackage, preserving every MODIS boundary component.
// The little-endian WKB and grid assumptions are checked before any output.
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <cstring>
#include <fstream>
#include <iostream>
#include <stdexcept>
#include <string>
#include <unordered_map>
#include <vector>
#include <sqlite3.h>

using Bytes = std::vector<uint8_t>;
struct Reader {
    const uint8_t *pos, *end;
    template <typename T> T get() {
        if (size_t(end-pos)<sizeof(T)) throw std::runtime_error("short read");
        T v;
        std::memcpy(&v,pos,sizeof v);
        pos+=sizeof v;
        return v;
    }
};

static void require(bool ok, const char *msg) {
    if (!ok) throw std::runtime_error(msg);
}

static void varint(Bytes &buf, unsigned value) {
    while (value>127) {
        buf.push_back(uint8_t(value | 128));
        value>>=7;
    }
    buf.push_back(value);
}

static unsigned zig(int v) { return v<0 ? unsigned(-2*v-1) : unsigned(2*v); }

struct Ring {
    int x,y;
    bool hole;
    Bytes edges;
};

static std::vector<Ring> parse(Reader src, double &error) {
    require(src.end-src.pos>=40 && !std::memcmp(src.pos,"GP\x00\x03\xe6\x10\x00\x00",8),"gpkg header");
    src.pos+=40;
    require(src.get<uint8_t>()==1 && src.get<uint32_t>()==6,"expected multipolygon");
    const unsigned count=src.get<uint32_t>();
    std::vector<Ring> rings;
    for (unsigned p=0;p<count;++p) {
        require(src.get<uint8_t>()==1 && src.get<uint32_t>()==3,"expected polygon");
        const unsigned nr=src.get<uint32_t>();
        require(nr,"empty polygon");
        for (unsigned r=0;r<nr;++r) {
            const unsigned n=src.get<uint32_t>();
            int x=0,y=0;
            Ring ring{0,0,r!=0,{}};
            for (unsigned j=0;j<n;++j) {
                const double lon=src.get<double>(),lat=src.get<double>();
                require(std::abs(lat)<=90 && std::abs(lon)<=180.01,"coordinate range");
                const double gx=240.0*lon*std::cos(lat*3.141592653589793/180.0),gy=240.0*lat;
                int a=int(std::round(gx)),b=int(std::round(gy));
                const double err=std::max(std::abs(a-gx),std::abs(b-gy));
                error=std::max(error,err);
                if (err>0.001) throw std::runtime_error("off-grid");
                if (j==0) {
                    ring.x=a; ring.y=b;
                } else if (x!=a || y!=b) {
                    if (std::abs(a-x)+std::abs(b-y)!=1) throw std::runtime_error("non-unit edge");
                    ring.edges.push_back(a>x ? 0 : b>y ? 1 : a<x ? 2 : 3);
                }
                x=a; y=b;
            }
            require(x==ring.x && y==ring.y && ring.edges.size()>=4 && !(ring.edges.size()%2),"bad closure");
            rings.push_back(std::move(ring));
        }
    }
    require(!rings.empty() && src.pos==src.end,"unexpected WKB");
    return rings;
}

static Bytes encode(const std::vector<Ring> &rings) {
    Bytes record;
    varint(record,unsigned(rings.size()));
    int x=0,y=0;
    for (const auto &r:rings) {
        varint(record,zig(r.x-x));
        varint(record,zig(r.y-y));
        x=r.x; y=r.y;
        varint(record,unsigned(r.edges.size()-4)+unsigned(r.hole));
        for (size_t i=0;i<r.edges.size();++i) {
            if (!(i%4)) record.push_back(0);
            record.back()|=uint8_t(r.edges[i]<<((i%4)*2));
        }
    }
    return record;
}

static unsigned unpack(Reader &r) {
    unsigned v=0;
    for (unsigned shift=0;shift<=28;shift+=7) {
        const uint8_t byte=r.get<uint8_t>();
        v|=unsigned(byte&127)<<shift;
        if (!(byte&128)) return v;
    }
    throw std::runtime_error("varint overflow");
}

static int unzig(unsigned v) { return v%2 ? -int(v/2)-1 : int(v/2); }

static void verify(const Bytes &data,const std::vector<Ring> &source) {
    Reader r{data.data(),data.data()+data.size()};
    require(unpack(r)==source.size(),"ring count changed");
    int x=0,y=0;
    for (const auto &ring:source) {
        x+=unzig(unpack(r)); y+=unzig(unpack(r));
        require(x==ring.x && y==ring.y,"anchor changed");
        unsigned n=unpack(r);
        require((n&1)==unsigned(ring.hole) && (n&~1u)+4==ring.edges.size(),"topology changed");
        uint8_t value=0;
        for (unsigned j=0;j<ring.edges.size();++j) {
            if (!(j%4)) value=r.get<uint8_t>();
            require((value&3)==ring.edges[j],"edge changed");
            value>>=2;
        }
    }
    require(r.pos==r.end,"trailing bytes");
}

int main(int argc,char **argv) {
    if (argc!=4) return 2;
    std::ifstream input(argv[2],std::ios::binary);
    require(input.good(),"missing annual registry");
    std::unordered_map<uint32_t,size_t> order;
    uint32_t entry[4];
    while(input.read(reinterpret_cast<char*>(entry),sizeof entry)) {
        require(order.emplace(entry[0],order.size()).second,"duplicate id");
    }
    std::vector<Bytes> records(order.size());
    sqlite3 *db=nullptr;
    sqlite3_stmt *row=nullptr;
    require(sqlite3_open_v2(argv[1],&db,SQLITE_OPEN_READONLY,nullptr)==SQLITE_OK,"database");
    require(sqlite3_prepare_v2(db,"SELECT id,geom FROM ba",-1,&row,nullptr)==SQLITE_OK,"schema");
    uint64_t total=0,holes=0,parts=0,exceptions=0;
    double error=0;
    int status;
    while ((status=sqlite3_step(row))==SQLITE_ROW) {
        auto code=sqlite3_column_int64(row,0);
        const auto *geo=static_cast<const uint8_t*>(sqlite3_column_blob(row,1));
        int length=sqlite3_column_bytes(row,1);
        require(code>0 && code<=UINT32_MAX && geo && length>40,"invalid event");
        auto &record=records.at(order.at(uint32_t(code)));
        require(record.empty(),"duplicate shape");
        std::vector<Ring> rings;
        double local=0;
        try {
            rings=parse({geo,geo+length},local);
        } catch (const std::runtime_error &e) {
            // Store the full unmodified WKB for irregular and clipped shapes.
            if (exceptions<3) std::cerr<<code<<" "<<e.what()<<"\n";
            ++exceptions;
            varint(record,0); varint(record,length-40);
            record.insert(record.end(),geo+40,geo+length);
            continue;
        }
        error=std::max(error,local);
        for(const auto &ring:rings) {
            total+=ring.edges.size();
            if(ring.hole) ++holes; else ++parts;
        }
        record=encode(rings);
        verify(record,rings);
    }
    require(status==SQLITE_DONE,"sqlite read failed");
    sqlite3_finalize(row); sqlite3_close(db);
    std::ofstream out(argv[3],std::ios::binary);
    out.write("FLA1",4);
    uint32_t size=records.size();
    out.write(reinterpret_cast<const char*>(&size),4);
    for (const auto &record:records) {
        require(!record.empty(),"missing event");
        out.write(reinterpret_cast<const char*>(record.data()),record.size());
    }
    out.close();
    require(out.good(),"write failed");
    std::cout<<size<<" "<<parts<<" "<<holes<<" "<<total<<" "<<exceptions<<" "<<error<<"\n";
}
