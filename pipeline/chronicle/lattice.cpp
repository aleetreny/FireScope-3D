// Decode each closed FLA1 ring, sweep vertical edges at half-cell y, and
// check filled cell count against the exact integer shoelace area.
#include <algorithm>
#include <cstdint>
#include <iostream>
#include <stdexcept>
#include <fstream>
#include <vector>
#include <string>
using namespace std;
void check(bool ok,const char* msg) { if(!ok) throw runtime_error(msg); }
struct Source {
    ifstream stream;
    explicit Source(const char* path):stream(path,ios::binary) {}
    unsigned byte() { int b=stream.get(); check(b>=0,"truncated stream"); return unsigned(b); }
    unsigned var() {
        unsigned v=0;
        for (unsigned k=0;k<=28;k+=7) {
            auto b=byte();
            v|=(b&127)<<k;
            if (b<128) return v;
        }
        throw runtime_error("invalid integer");
    }
    int delta() { unsigned v=var();return (v&1)?-int(v/2)-1:int(v/2); }
};
void put(ofstream &s,uint32_t u) { s.write(reinterpret_cast<char*>(&u),4); }
int main(int argc,char **argv) {
    if(argc!=4) return 2;
    Source src(argv[1]);
    ofstream out(argv[2],ios::binary), counts(argv[3],ios::binary);
    check(src.byte()=='F' && src.byte()=='L' && src.byte()=='A' && src.byte()=='1',"bad magic");
    uint32_t total=0;
    src.stream.read(reinterpret_cast<char*>(&total),4);
    vector<uint32_t> crossing;
    uint64_t all=0;
    for(unsigned i=0;i<total;i++) {
        unsigned n=src.var();
        if (!n) { unsigned length=src.var();src.stream.seekg(length,ios::cur);put(counts,0);continue; }
        int x=0,y=0;
        int64_t area2=0;
        crossing.clear();
        for(unsigned k=0;k<n;k++){
            x+=src.delta(); y+=src.delta();
            int a=x,b=y;
            unsigned header=src.var(),steps=(header&~1u)+4;
            int64_t twice=0;
            unsigned block=0;
            for(unsigned z=0;z<steps;z++){
                if(!(z%4)) block=src.byte();
                int nowX=a,nowY=b;
                switch(block&3) {
                    case 0: ++a;break;
                    case 1: ++b;break;
                    case 2: --a;break;
                    case 3: --b;break;
                }
                block>>=2;
                twice+=int64_t(nowX)*b-int64_t(nowY)*a;
                if(nowY!=b){
                    int j=min(nowY,b)+21600,l=a+43200;
                    check(j>=0 && j<43200 && l>=0 && l<86400,"invalid cell coordinate");
                    crossing.push_back(uint32_t(j)*86400u+uint32_t(l));
                }
            }
            check(x==a && y==b,"unclosed boundary");
            area2+=(header&1)?-abs(twice):abs(twice);
        }
        sort(crossing.begin(),crossing.end());
        check(crossing.size()%2==0,"odd crossings");
        unsigned size=0;
        for(size_t p=0;p<crossing.size();p+=2) {
            auto lo=crossing[p],hi=crossing[p+1];
            check(lo/86400==hi/86400,"bad scanline");
            for(auto cell=lo;cell<hi;cell++) put(out,cell);
            size+=hi-lo;
        }
        check(int64_t(size)*2==area2 && size>0,"area mismatch");
        put(counts,size);all+=size;
    }
    check(src.stream.peek()==EOF,"trailing bytes");
    out.close();counts.close();
    check(out.good() && counts.good(),"write failure");
    cout<<all<<endl;
}
